# Portfolio Case Study: Miga Turnos

## Problem

A small bakery needs a weekly schedule that an owner can prepare quickly and employees can check on a phone. A future Spanish-language assistant should reduce the friction of common schedule questions and changes without bypassing application permissions.

## Product direction

The interface centers the weekly team schedule, uses explicit draft and published states, and makes an employee’s next shift the first thing shown in their personal view. The app and future messaging assistant are designed to share backend operations.

## Technical decisions

The first slice uses Node.js 24, built-in SQLite, and a small PWA client. This kept local setup dependency-free while providing a persistent backend boundary for manual scheduling. The architecture reserves n8n and DeepSeek via OpenRouter for later interpretation and orchestration; model output will never carry authorization.

## Current implementation

The owner-to-employee vertical slice is implemented with fictional seed data, role checks, persistent schedules, publication state, and a basic audit log. The demo profile selector is explicitly a local authentication mock.

## Next milestones

Add edit/remove/custom time validation and complete auditing; then introduce shared agent operations with preview/confirm protections; select Telegram or WhatsApp only when messaging integration is needed; replace demo identity and prepare production deployment.

## Evidence

The project reports only checks executed against the current implementation. It does not claim usability study results, production readiness, measured AI accuracy, or labor-law compliance.
