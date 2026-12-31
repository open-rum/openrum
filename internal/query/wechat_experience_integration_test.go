//go:build integration

package query

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestWeChatExperience(t *testing.T) {
	db := openClickHouseIntegrationDatabase(t)
	ctx := t.Context()
	if err := migrate.ClickHouseUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	at := time.Now().UTC().Truncate(time.Minute).Add(-time.Hour)
	project := uuid.New()
	for _, e := range []struct{ scene, typ, sdk string }{{"1001", "mobile_vital", "wechat-miniprogram"}, {"1011", "error", "wechat-miniprogram"}, {"1011", "api", "wechat-miniprogram"}, {"1001", "error", "react-native"}} {
		_, err := db.ExecContext(ctx, `INSERT INTO rum_events(project_id,event_id,session_id,timestamp,environment,sdk_name,anonymous_user_id,event_type,metric_name,metric_value,attributes)
 VALUES(?,?,?,?,'production',?,'visitor',?,'APP_START_COLD',740,?)`, project, uuid.New(), uuid.New(), at, "@openrum/"+e.sdk, e.typ, map[string]string{"tag.wx.scene": e.scene, "tag.wx.version": "8.0.51", "tag.wx.library": "3.7.0"})
		if err != nil {
			t.Fatal(err)
		}
	}
	repo := NewPerformanceRepository(db)
	f := MobilePerformanceFilters{View: "wechat", ProjectID: project, From: at, To: at.Add(time.Hour), Environment: "production", WeChatVersion: "8.0.51", BaseLibrary: "3.7.0"}
	data, err := repo.GetMobile(ctx, f)
	if err != nil || len(data.WeChat) != 5 {
		t.Fatalf("cohorts %+v %v", data.WeChat, err)
	}
	for _, v := range data.WeChat {
		if v.Dimension == "total" && (v.Visitors != 1 || v.Affected != 1 || v.Sessions != 3 || v.Failures != 1 || v.Requests != 1 || v.Cold == nil || *v.Cold != 740 || v.Initial != nil) {
			t.Fatalf("total %+v", v)
		}
	}
	f.Scene = "1011"
	data, err = repo.GetMobile(ctx, f)
	if err != nil || len(data.WeChat) != 4 || data.WeChat[0].Cold != nil || data.WeChat[0].Sessions != 2 {
		t.Fatalf("filtered %+v %v", data.WeChat, err)
	}
}
