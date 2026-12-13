package devdata

import (
	"hash/crc32"
	"net/url"
	"strconv"
)

// Separate buckets keep experiments stable for returning customers without
// consuming random draws from the traffic generator or exposing identifiers.
func storeTags(session sessionSeed, route string) map[string]string {
	visitor := session.userID
	if visitor == "" {
		visitor = "guest-" + strconv.Itoa(session.visitorIndex)
	}
	visit := strconv.Itoa(session.visitIndex)
	bucket := func(field, key string) uint32 { return crc32.ChecksumIEEE([]byte(field+":"+key)) % 100 }
	tier := "guest"
	if session.userID != "" {
		switch n := bucket("tier", visitor); {
		case n < 68:
			tier = "standard"
		case n < 93:
			tier = "plus"
		default:
			tier = "gold"
		}
	}
	tags := map[string]string{"customer_tier": tier, "channel": storeChannel(session.referrer)}
	if route != "/cart" && route != "/checkout" {
		return tags
	}
	size := "1"
	switch n := bucket("items", visit); {
	case n >= 90:
		size = "5+"
	case n >= 66:
		size = "3-4"
	case n >= 39:
		size = "2"
	}
	tags["cart_size"] = size
	if route != "/checkout" {
		return tags
	}
	tags["checkout_variant"] = "multi_step"
	if bucket("checkout", visitor) < 32 {
		tags["checkout_variant"] = "one_page"
	}
	tags["shipping_method"] = "standard"
	if bucket("shipping", visit) < 24 || tier == "gold" {
		tags["shipping_method"] = "express"
	}
	payment := "card"
	n := bucket("payment", visit)
	switch session.client.Country {
	case "CN":
		if n < 48 {
			payment = "alipay"
		} else if n < 90 {
			payment = "wechat_pay"
		}
	case "IN":
		if n < 71 {
			payment = "upi"
		}
	case "JP":
		if n < 35 {
			payment = "paypay"
		}
	default:
		if n < 26 {
			payment = "paypal"
		}
	}
	tags["payment_method"] = payment
	return tags
}

func storeChannel(referrer string) string {
	u, err := url.Parse(referrer)
	if err != nil {
		return "referral"
	}
	switch u.Hostname() {
	case "":
		return "direct"
	case "www.google.com", "www.baidu.com", "www.bing.com":
		return "organic_search"
	case "weixin.qq.com", "www.xiaohongshu.com":
		return "social"
	case "ads.example-network.com":
		return "paid_display"
	case "mail.example.com":
		return "email"
	default:
		return "referral"
	}
}
