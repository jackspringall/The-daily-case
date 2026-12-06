create role anon; create role authenticated; create role service_role bypassrls;
create role authenticator noinherit login password 'local_test_only';
grant anon,authenticated,service_role to authenticator;
create schema if not exists auth;
