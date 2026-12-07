package config

import (
	"testing"
	"time"
)

func TestConsumerFlushInterval(t *testing.T) {
	for _, test := range []struct {
		raw   string
		want  time.Duration
		valid bool
	}{
		{"", 10 * time.Millisecond, true}, {"1ms", time.Millisecond, true}, {"50ms", 50 * time.Millisecond, true}, {"1s", time.Second, true},
		{"0s", 0, false}, {"2s", 0, false}, {"-1ms", 0, false}, {"500us", 0, false}, {"invalid", 0, false},
	} {
		t.Run(test.raw, func(t *testing.T) {
			env := map[string]string{"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:4173", "POSTGRES_DSN": "postgres://local/test", "CLICKHOUSE_DSN": "clickhouse://localhost/test", "KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379", "OPENRUM_CONSUMER_FLUSH_INTERVAL": test.raw}
			cfg, err := load(ServiceConsumer, mapLookup(env))
			if (err == nil) != test.valid {
				t.Fatalf("load error=%v valid=%v", err, test.valid)
			}
			if test.valid && cfg.ConsumerFlushInterval != test.want {
				t.Fatalf("interval=%s want=%s", cfg.ConsumerFlushInterval, test.want)
			}
		})
	}
}

func TestConsumerWorkerCount(t *testing.T) {
	for _, test := range []struct {
		raw   string
		want  int
		valid bool
	}{
		{"", 4, true}, {"1", 1, true}, {"12", 12, true}, {"64", 64, true},
		{"0", 0, false}, {"65", 0, false}, {"-1", 0, false}, {"1.5", 0, false}, {"many", 0, false},
	} {
		t.Run(test.raw, func(t *testing.T) {
			env := map[string]string{"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:4173", "POSTGRES_DSN": "postgres://local/test", "CLICKHOUSE_DSN": "clickhouse://localhost/test", "KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379", "OPENRUM_CONSUMER_WORKERS": test.raw}
			cfg, err := load(ServiceConsumer, mapLookup(env))
			if (err == nil) != test.valid {
				t.Fatalf("load error=%v valid=%v", err, test.valid)
			}
			if test.valid && cfg.ConsumerWorkers != test.want {
				t.Fatalf("workers=%d want=%d", cfg.ConsumerWorkers, test.want)
			}
		})
	}
}

func TestConsumerBatchingSettings(t *testing.T) {
	base := func(extra map[string]string) map[string]string {
		env := map[string]string{"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:4173", "POSTGRES_DSN": "postgres://local/test", "CLICKHOUSE_DSN": "clickhouse://localhost/test", "KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379"}
		for key, value := range extra {
			env[key] = value
		}
		return env
	}
	defaults, err := load(ServiceConsumer, mapLookup(base(nil)))
	if err != nil {
		t.Fatal(err)
	}
	if defaults.ConsumerMaxBatchRows != 10_000 || defaults.ConsumerWorkerBatchRows != 500 ||
		defaults.ConsumerWorkerLinger != 100*time.Millisecond || !defaults.ConsumerParallelViews {
		t.Fatalf("defaults=%d/%d/%s/%v", defaults.ConsumerMaxBatchRows, defaults.ConsumerWorkerBatchRows, defaults.ConsumerWorkerLinger, defaults.ConsumerParallelViews)
	}
	for _, test := range []struct {
		name  string
		env   map[string]string
		valid bool
	}{
		{"max rows lower bound", map[string]string{"OPENRUM_CONSUMER_MAX_BATCH_ROWS": "100", "OPENRUM_CONSUMER_WORKER_BATCH_ROWS": "100"}, true},
		{"max rows too small", map[string]string{"OPENRUM_CONSUMER_MAX_BATCH_ROWS": "99"}, false},
		{"max rows too large", map[string]string{"OPENRUM_CONSUMER_MAX_BATCH_ROWS": "100001"}, false},
		{"worker rows above writer cap", map[string]string{"OPENRUM_CONSUMER_MAX_BATCH_ROWS": "1000", "OPENRUM_CONSUMER_WORKER_BATCH_ROWS": "1001"}, false},
		{"worker rows zero", map[string]string{"OPENRUM_CONSUMER_WORKER_BATCH_ROWS": "0"}, false},
		{"linger disabled", map[string]string{"OPENRUM_CONSUMER_WORKER_LINGER": "0s"}, true},
		{"linger too long", map[string]string{"OPENRUM_CONSUMER_WORKER_LINGER": "2s"}, false},
		{"linger negative", map[string]string{"OPENRUM_CONSUMER_WORKER_LINGER": "-1ms"}, false},
		{"parallel views off", map[string]string{"OPENRUM_CONSUMER_PARALLEL_VIEWS": "false"}, true},
		{"parallel views invalid", map[string]string{"OPENRUM_CONSUMER_PARALLEL_VIEWS": "sometimes"}, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := load(ServiceConsumer, mapLookup(base(test.env)))
			if (err == nil) != test.valid {
				t.Fatalf("load error=%v valid=%v", err, test.valid)
			}
		})
	}
}
