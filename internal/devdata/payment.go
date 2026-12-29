package devdata

import (
	"math/rand"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"openrum/internal/event"
)

// Only the storefront preset opts in. A missing intent means the shopper left
// before submitting, and a rejected intent never reaches the orders endpoint.
func checkoutResult(session sessionSeed, page *Page, events []event.EventV1, at time.Time, random *rand.Rand) ([]event.EventV1, *event.EventV1) {
	method := storeTags(session, page.Route)["payment_method"]
	platform := "Web"
	if session.client.Device != nil && session.client.Device.OSName != "" {
		platform = session.client.Device.OSName
	} else if strings.Contains(session.client.UserAgent, "Mobile") {
		platform = "H5"
	}
	psp, decline := "Airwallex", 0.04
	switch method {
	case "paypal":
		psp, decline = "PayPal", 0.08
	case "upi":
		psp, decline = "Razorpay", 0.11
	case "paypay":
		psp, decline = "Adyen", 0.06
	case "card":
		psp, decline = "Stripe", 0.09
		if random.Intn(3) == 0 {
			psp, decline = "Adyen", 0.06
		}
	}
	var intent *event.APIRequest
	var reason string
	start := at.Add(7 * time.Second)
	duration := 0.0
	kept := events[:0]
	for _, ev := range events {
		req := ev.Request
		switch {
		case req != nil && strings.HasSuffix(req.URL, "/api/payments/intent"):
			intent = req
			ev.Timestamp = timestamp(start)
			duration = req.DurationMS
			switch {
			case req.Failure == "timeout":
				reason = "Timeout"
			case req.Failure == "network":
				reason = "Network error"
			case req.Status == nil || *req.Status >= 500:
				reason = "Provider unavailable"
			case *req.Status == 402 || occurs(decline, random):
				status := 402
				req.Status, req.TransferSize = &status, nil
				auth := "Wallet authorization failed"
				if method == "card" {
					auth = "3DS failed"
				}
				reason = []string{"Declined", "Insufficient funds", auth, "Risk rejected"}[random.Intn(4)]
			}
		case req != nil && strings.HasSuffix(req.URL, "/api/orders"):
			if intent == nil || reason != "" {
				continue
			}
			ev.Timestamp = timestamp(start.Add(time.Duration(duration+1) * time.Millisecond))
			duration += req.DurationMS + 1
			if req.Status == nil || *req.Status >= 400 {
				reason = "Order confirmation failed"
			}
		}
		kept = append(kept, ev)
	}
	// The page definitions are shared by every session.
	page.Errors = slices.Clone(page.Errors)
	for i, e := range page.Errors {
		if e.Name == "PaymentDeclinedError" {
			page.Errors[i].Odds = 0
			if intent != nil && intent.Status != nil && *intent.Status == 402 {
				page.Errors[i].Odds = 1
			}
		}
	}
	if intent == nil {
		return kept, nil
	}
	attr := map[string]string{"platform": platform, "psp": psp, "payment_method": method, "currency": "CNY"}
	result := &event.EventV1{
		EventID: uuid.NewString(), Type: event.EventTypeCustom, Name: "purchase",
		Timestamp:  timestamp(start.Add(time.Duration(duration+100) * time.Millisecond)),
		Attributes: attr, Measurements: map[string]float64{"duration_ms": round(duration, 1)},
	}
	result.Measurements["amount"] = round((Range{Min: 79, Max: 2400, Skew: 1.7}).draw(random), 2)
	if reason == "" {
		result.Measurements["items"] = float64(1 + random.Intn(4))
	} else {
		attr["reason"] = reason
		result.Name = "payment_failed"
		kept = append(kept, *result, event.EventV1{
			EventID: uuid.NewString(), Type: event.EventTypeLog, Timestamp: result.Timestamp,
			Level: "error", Logger: "payment", Message: "payment failed", Attributes: attr,
		})
	}
	return kept, result
}
