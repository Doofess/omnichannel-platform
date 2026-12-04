# First implementation task — preserved from M022

> Pilot client scope update: earlier public/member website and web app proposals in this document are revised by D146. D145 specifies iOS/Android for every role and pilot-only Windows Electron for all four staff roles; the API host remains without member UI. Historical proposal/source wording below is preserved.

Status: historical assistant-proposed implementation task. D155 now authorizes building under one plan per subsystem; the first covers the monorepo scaffold, booking domain and PostgreSQL schema/invariants tested locally. Code lives in this repository (D156); use the current plan under docs/superpowers/plans/ once written. Cloud provisioning/purchasing remain unauthorized.

`````text
Codex Task 001 — Booking Platform Foundation

Create the initial TypeScript monorepo for our omnichannel platform's standalone booking MVP.

Goal

Deliver a maintainable booking backend foundation for a single gym branch, ready for future multi-branch and multi-tenant expansion. Do not implement POS, payments, membership billing, or inventory.

Technology

pnpm workspaces

Next.js web application with versioned API routes

Expo / React Native mobile application scaffold

Supabase PostgreSQL and Auth

Drizzle ORM

Zod validation

Vitest

OpenAPI 3.1 contracts

Domain requirements

Support one-to-one personal training and other appointment-based services.

Implement database migrations for:

organizations

branches

customers

staff memberships and branch access

services and branch offerings

bookable resources and provider eligibility

regular schedules and exceptions

branch booking policies

appointments and resource reservations

appointment events

API idempotency records

outbox events

Architecture rules

Model organization and branch boundaries from the beginning.

Keep shared domain logic independent of frontend frameworks.

Never expose service-role credentials to clients.

Enforce staff permissions on the backend and implement defense-in-depth RLS.

Prevent double booking using PostgreSQL transactions and exclusion constraints.

Store timestamps as timestamptz and resolve schedules using IANA timezones.

Use integer minor units for prices.

Keep booking API contracts stable and versioned.

Treat payment integration, memberships, and POS as future modules.

Document design decisions and unresolved assumptions.

First deliverables

Monorepo structure

Database migrations and seed data

Typed shared schemas

Initial availability and appointment API contracts

Authorization test matrix

Concurrent booking integration tests

README, architecture documentation, and AGENTS.md

Start by inspecting the repository if one exists. Prepare a concise implementation plan, then implement the foundation in small, testable steps. Do not invent third-party payment integrations or production credentials.
`````
