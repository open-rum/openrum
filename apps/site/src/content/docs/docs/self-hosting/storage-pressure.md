---
title: Data retention and disk management
description: Set how long telemetry is kept, and detect, contain and recover from full disks with explicit sampling and Ingest protection.
appliesTo: Alpha
---

OpenRUM keeps control-plane metadata in PostgreSQL, raw telemetry and rollups in ClickHouse, and
optional Source Map Artifacts and uploaded avatars in object storage. Retention keeps that data
bounded day to day; the storage-pressure guard protects the Instance when a disk fills anyway.

## Retention policy

Configure instance defaults under **System Settings → Data lifecycle** and per-Project overrides
under **Project settings → Data management**. Defaults are 14 days for raw Events (`1`–`90`),
90 days for aggregates (`1`–`730`), and Source Maps kept with their Release.

- Keep raw Event retention as short as investigation and compliance allow; do not keep unbounded
  Event history.
- Aggregates may outlive raw Events, provided they do not retain identifying attributes.
- ClickHouse expires data with TTL and partition drops. Never run ad-hoc bulk `DELETE` queries,
  and estimate merge, disk and query impact before shortening a window.
- Cleanup, maintenance, Project data purge and Project deletion run as previewed, audited,
  rate-limited jobs that verify nothing is left in ClickHouse or object storage.
- Kafka and Redis are not long-term stores. Source Map Artifacts follow the bucket's own lifecycle
  rules, separate from Event retention.
- Backup retention is separate from live retention; a restore must still honour deletion and
  privacy commitments. See [Backup and restore](/docs/self-hosting/backup-restore/) and
  [Privacy](/docs/self-hosting/security/privacy/).

To verify that a policy reached new rows, see
[Retention evidence](/docs/self-hosting/dependencies/#retention-evidence).

## When a disk fills

A full disk does not have one universal failure mode. ClickHouse pressure delays
query visibility, Kafka pressure stops durable Ingest acknowledgements, and
PostgreSQL pressure interrupts the control plane. OpenRUM never turns a failed
Kafka acknowledgement into a successful response.

### Alerts to install

Enable both `serviceMonitor` and `prometheusRules` in the Helm values. The bundled
rules cover:

- persistent-volume free bytes, inode exhaustion, predicted fill time and node DiskPressure;
- ClickHouse capacity-probe failure and automatic guard activation;
- ClickHouse insert errors and data freshness;
- Kafka Consumer lag and configured retention headroom.

The PVC rules cover claims in the OpenRUM release namespace. Managed PostgreSQL,
Kafka or ClickHouse in another namespace or provider still require the provider's
disk alarms.

### Automatic ClickHouse protection

The storage-pressure guard reads ClickHouse `system.disks` every 30 seconds. At
90% used it caps the Browser SDK's Event, error and API sampling rates at 10%.
At 95% used, Ingest opens a hard-stop circuit breaker and returns an empty `202`
acceptance without reading or publishing the envelope. This deliberate drop
prevents a retry storm while ClickHouse is critically full. Both protections
release only after usage falls below 90%.

```yaml
config:
  kafkaRetentionDuration: 168h # set this to the real topic retention
  storagePressure:
    guardEnabled: true
    warningFreeRatio: "0.15"
    criticalFreeRatio: "0.10"
    hardStopFreeRatio: "0.05"
    recoveryFreeRatio: "0.10"
    emergencySampleRate: "0.10"
    pollInterval: 30s
serviceMonitor:
  enabled: true
prometheusRules:
  enabled: true
```

In a single-node deployment, the guard is on by default with the same thresholds. To change them,
set the matching variables in `.env.production` and recreate the container with
`compose up -d openrum` (see the `compose` function in
[Production Docker operations](/docs/self-hosting/docker-operations/)):

```sh title=".env.production"
OPENRUM_KAFKA_RETENTION_DURATION=168h # set this to the real topic retention
OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=true
OPENRUM_STORAGE_WARNING_FREE_RATIO=0.15
OPENRUM_STORAGE_CRITICAL_FREE_RATIO=0.10
OPENRUM_STORAGE_HARD_STOP_FREE_RATIO=0.05
OPENRUM_STORAGE_RECOVERY_FREE_RATIO=0.10
OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE=0.10
OPENRUM_STORAGE_POLL_INTERVAL=30s
```

A single host without Prometheus can rely on the Console instead: the global banner and
**System Settings → Instance overview** show capacity and any active protection. Still
watch host disk space with your own monitoring, since Kafka, PostgreSQL and ClickHouse share
the host's disk.

The ClickHouse account must be able to read `system.disks`. If it cannot before a
hard stop has been observed, the guard fails open, emits
`openrum_storage_capacity_probe_success 0`, and reports capacity as unknown. A
known hard stop stays latched until a successful reading confirms recovery. This
protection does not resize storage and does not protect a Kafka disk hosted elsewhere.

### What operators see

Every Console route shows a top banner for low capacity, automatic sampling and
the Ingest hard stop. Instance Settings also shows used/free capacity and the
active protection. Project routes retain the data-delay badge.

Once a threshold is active, an Instance Owner can select **Clean up old data**
from the hard-stop banner, or open **System Settings → Data lifecycle →
Emergency storage recovery**:

1. Generate the recommended cleanup plan. OpenRUM selects complete old
   Project/month groups; no command line is required.
2. Review current usage, estimated space release and projected usage. Only a
   calendar month that ended more than 24 hours ago is eligible; a quiet current
   month is never selected.
3. Enter the confirmation phrase and reverify your Owner identity. The Console then tracks
   the background job.
4. The capacity guard checks the result and reopens Ingest only after usage is
   below 90%.

Emergency cleanup differs from ordinary retention. It drops complete ClickHouse
partitions to avoid a large rewrite on an already-full disk. If the safe old
months cannot reach the 85% target, the Console explicitly says that storage
must still be expanded. Deletion is irreversible.

Follow the [ClickHouse](/docs/self-hosting/dependencies/#clickhouse) and
[Kafka](/docs/self-hosting/dependencies/#kafka) guidance for recovery. Never delete database
files, Kafka topics or Docker volumes merely to make free space.
