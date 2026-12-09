package query

import "time"

// clickhouse-go binds a positional time.Time at second precision. Pair this
// expression with dateTime64Arg when comparing against DateTime64(3) columns.
const dateTime64Param = "toDateTime64(?,3,'UTC')"

const (
	eventTimeRange          = "timestamp>=" + dateTime64Param + " AND timestamp<" + dateTime64Param
	eventTimeRangeInclusive = "timestamp>=" + dateTime64Param + " AND timestamp<=" + dateTime64Param
	eventCursorParams       = "(" + dateTime64Param + ",?)"
)

func dateTime64Arg(t time.Time) string {
	return t.UTC().Format("2006-01-02 15:04:05.000")
}
