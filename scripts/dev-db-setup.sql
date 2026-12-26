-- One-time setup for a locally installed PostgreSQL (instead of deploy/docker-compose.dev.yml).
-- Creates the database and the three roles the API uses, with the development-only passwords from
-- backend/src/Inventory.API/appsettings.Development.json. Never use these passwords on a server.
--
-- Run as the PostgreSQL superuser (psql asks for the password you chose when installing PostgreSQL):
--   & "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -f scripts/dev-db-setup.sql
--
-- Safe to run again: existing roles and the database are left as they are.
--
--   ims_owner     owns the database and schema; the API runs migrations as this role
--   ims_app       tenant requests; subject to row-level security
--   ims_platform  Super Admin, provisioning, jobs; BYPASSRLS
-- The first migration creates the schemas, tables and grants.

\set ON_ERROR_STOP on

SELECT 'CREATE ROLE ims_owner LOGIN PASSWORD ''dev_only_change_me'''
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_owner') \gexec

SELECT 'CREATE ROLE ims_app LOGIN PASSWORD ''dev_only_app'''
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_app') \gexec

SELECT 'CREATE ROLE ims_platform LOGIN BYPASSRLS PASSWORD ''dev_only_platform'''
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_platform') \gexec

SELECT 'CREATE DATABASE inventory OWNER ims_owner ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'inventory') \gexec

GRANT CONNECT ON DATABASE inventory TO ims_app, ims_platform;

\echo 'Done: database "inventory" with roles ims_owner, ims_app and ims_platform.'
