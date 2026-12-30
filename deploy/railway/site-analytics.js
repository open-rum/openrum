// This file is only copied into the official website build.
(() => {
  if (
    location.origin !== "https://openrum.dev" ||
    window.self !== window.top ||
    document.documentElement.hasAttribute("data-language-redirect") ||
    navigator.globalPrivacyControl ||
    navigator.doNotTrack === "1"
  )
    return;

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = gtag;
  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });

  let referrer = "";
  try {
    referrer = new URL(document.referrer).origin;
  } catch {
    // Direct visit.
  }
  gtag("set", {
    cookie_domain: "none",
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: location.origin + location.pathname,
    page_referrer: referrer,
  });
  // The container configures GA4. A second config can double count views.
  gtag("js", new Date());
  const tag = document.createElement("script");
  tag.async = true;
  tag.referrerPolicy = "origin";
  tag.src = "https://www.googletagmanager.com/gtm.js?id=GTM-5WNMQRW6";
  document.head.append(tag);
})();
