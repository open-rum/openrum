---
title: Data lifecycle
description: Retention, expiry and controlled cleanup for raw and aggregate telemetry.
appliesTo: Alpha
---

OpenRUM stores control-plane metadata in PostgreSQL, raw telemetry and rollups in ClickHouse, and optional Source Map Artifacts and uploaded avatars in object storage. Each tier must follow an explicit, consistent retention policy.

## Principles

- Keep raw Event retention as short as investigation and compliance allow; do not keep unbounded Event history by default.
- Aggregates may outlive raw Events, provided they do not retain identifying attributes.
- ClickHouse uses TTL and partition drops; never run ad-hoc bulk `DELETE` queries during an incident.
- Cleanup, maintenance, Project data purge and Project deletion workflows require preview, audit logs, retries and rate limits, and verify zero leftover data in ClickHouse and object storage.
- Kafka and Redis are not long-term systems of record for analytics queries.
- Optional Source Map Artifacts follow object-storage lifecycle rules separate from Event retention.
- Backup retention is distinct from live data retention; restore workflows must respect deletion and privacy commitments.
- Estimate merge, disk and query impact before shortening retention windows and keep rollback evidence.

Configure instance defaults under **System Settings → Data lifecycle** and per-Project overrides under **Project settings → Data management**. For disk-pressure recovery see [Storage pressure](/docs/self-hosting/storage-pressure/), for backup boundaries see [Backup and restore](/docs/self-hosting/backup-restore/), and for privacy defaults see [Privacy](/docs/self-hosting/security/privacy/).
