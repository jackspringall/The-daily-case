"""Generate a private database release plan. Standard output contains answer keys.
Run only against approved staging/production; don't commit the input or output."""
import argparse, json, re
from collections import Counter
from datetime import date,timedelta
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument('first_day',type=date.fromisoformat)
p.add_argument('packs',nargs='+',type=Path)
p.add_argument('--solution-layout',required=True,choices=('current','legacy'),
               help='Use legacy when case_solutions has the correct_deductions column')
p.add_argument('--release-free',action='store_true',help='Set free rows to published with a future London midnight')
p.add_argument('--require-explanations',action='store_true',help='Require a private post-case explanation for every case')
args=p.parse_args()
if args.release_free:
    from datetime import datetime
    from zoneinfo import ZoneInfo
    if args.first_day<=datetime.now(ZoneInfo('Europe/London')).date():
        p.error('Free release must be scheduled for a future London date')
ids=set()
def q(value):
    return "'"+value.replace("'","''")+"'"
def j(value):
    return q(json.dumps(value,ensure_ascii=False))+'::jsonb'
def key(value):
    return isinstance(value,str) and bool(re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}",value))
def need(condition,message):
    if not condition:
        raise ValueError(message)
legacy=args.solution_layout=='legacy'
commands=["begin;","set local standard_conforming_strings=on;"]
commands+=["do $$", "begin", f"""
    if (
        select exists(select 1 from pg_catalog.pg_attribute
        where attrelid='public.case_solutions'::regclass
          and attname='correct_deductions' and attnum>0 and not attisdropped)
    ) is distinct from {'true' if legacy else 'false'} then
        raise exception 'Case solution layout does not match the plan';
    end if;
    if pg_catalog.has_any_column_privilege('anon','public.case_solutions','select')
       or pg_catalog.has_any_column_privilege('authenticated','public.case_solutions','select') then
        raise exception 'Case solutions must not be readable by player roles';
    end if;"""]
if args.require_explanations:
    commands+=["    if pg_catalog.to_regprocedure('public.daily_case_reveal(text)') is null then",
               "        raise exception 'Install the case reveal migration before loading explanations';",
               "    end if;"]
if args.release_free:
    commands.append(f"""
    if date {q(args.first_day.isoformat())} <= (statement_timestamp() at time zone 'Europe/London')::date then
        raise exception 'Case release plan is no longer scheduled in the future';
    end if;""")
commands+=["end", "$$;"]
for i,pack in enumerate(args.packs):
    day=(args.first_day+timedelta(days=i)).isoformat()
    cases=json.loads(pack.read_text())
    need(Counter(c['difficulty'] for c in cases)==Counter(['rookie','investigator','master']),f'{pack.name}: each tier must occur once')
    for c in cases:
        case=c['id']
        need(key(case) and case not in ids,'Case IDs must be valid and unique across dates')
        ids.add(case)
        need(isinstance(c['title'],str) and c['title'].strip() and isinstance(c['briefing'],str) and c['briefing'].strip(),'Missing case title or briefing')
        checks={}
        for rows,fields,min_count,max_count in [(c['suspects'],('name','role','description'),3,10),(c['evidence'],('name','description'),4,10)]:
            found=set()
            for row in rows:
                rid=row.get('id')
                need(key(rid) and rid not in found and all(isinstance(row.get(k),str) and row[k].strip() for k in fields),'Invalid public case content')
                need(set(row)==set(fields)|{'id'},'Public records contain an unexpected field')
                found.add(rid)
            need(min_count<=len(found)<=max_count,'Wrong number of case entries')
            checks[fields]=found
        people=checks[('name','role','description')]
        evidence=checks[('name','description')]
        sol=c['solution']
        need(sol['culprit_id'] in people,'Culprit is missing from suspects')
        need(isinstance(sol['hints'],list) and len(sol['hints'])==3 and all(isinstance(x,str) and x.strip() for x in sol['hints']),'Each case needs three ordered hints')
        correct=sol['supporting_evidence']
        need(isinstance(correct,list) and len(correct)>0 and len(set(correct))==len(correct) and all(x in evidence for x in correct),'Unknown or duplicate supporting evidence')
        links=sol['correct_connections']
        need(isinstance(links,list) and len(links)>0 and all(isinstance(x,list) and len(x)==2 and all(y in evidence for y in x) and x[0]<x[1] for x in links) and len({tuple(x) for x in links})==len(links),'Invalid case connections')
        is_free=c['difficulty']!='master'
        release=args.release_free and is_free
        at=f'(timestamp {q(day+" 00:00:00")} at time zone \'Europe/London\')' if release else 'null'
        status='published' if release else 'draft'
        cols=[q(case), f'date {q(day)}', q(c['difficulty']), q(c['title']),j(c['briefing']),j(c['suspects']),j(c['evidence']),q(status),at]
        commands.append("insert into public.daily_cases(id,case_date,difficulty,title,briefing,suspects,evidence,status,published_at) values ("+",".join(cols)+");")
        rules=dict(hints=sol['hints'],supporting_evidence=correct)
        reveal=sol.get('explanation')
        need(reveal is not None or not args.require_explanations,'Missing private case explanation')
        if reveal is not None:
            need(isinstance(reveal,dict) and set(reveal)=={'clues','deduction','red_herring'},'Invalid private case explanation')
            pair=reveal['clues']
            need(isinstance(pair,list) and len(pair)==2 and all(isinstance(x,str) and x in evidence for x in pair) and pair[0]!=pair[1],'Explanation must reference two different evidence entries')
            for field,limit in [('deduction',800),('red_herring',500)]:
                need(isinstance(reveal[field],str) and 0<len(reveal[field].strip())<=limit,'Invalid private explanation text')
            rules['explanation']=reveal
        names=['case_id','culprit_id']
        priv=[q(case),q(sol['culprit_id'])]
        if legacy:
            names.append('correct_deductions')
            priv.append(j(correct))
        names+=['correct_connections','scoring_rules']
        priv+=[j(links),j(rules)]
        commands.append("insert into public.case_solutions("+",".join(names)+") values ("+",".join(priv)+");")
commands.append("commit;")
print("\n".join(commands))
