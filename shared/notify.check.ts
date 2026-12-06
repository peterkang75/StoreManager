import assert from "node:assert/strict";
import { noticeOf, pushEndpointOk } from "./notify";
import { mustSendText, remindText, resultText } from "./orderAuto";

// only the browsers' own push services, https only
assert.ok(pushEndpointOk("https://fcm.googleapis.com/fcm/send/abc"));
assert.ok(pushEndpointOk("https://web.push.apple.com/QGk"));
assert.ok(pushEndpointOk("https://updates.push.services.mozilla.com/wpush/v2/x"));
for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.io/x", "https://evilpush.apple.com/x", "https://127.0.0.1/x", "https://a@web.push.apple.com/x", "https://web.push.apple.com:8443/x", "", null, 5])
  assert.equal(pushEndpointOk(bad), false, String(bad));

// the texts Crew already sends, as inbox entries
assert.deepEqual(noticeOf(remindText("Pearl", "20:00", [])), { title: "Pearl basket is ready to check", body: "Sends at 8:00 pm." });
assert.deepEqual(noticeOf(mustSendText("Pearl", "2026-12-14")), { title: "Pearl basket for Mon 14 Dec must be sent today", body: "Check it and send it on the Order screen." });
assert.deepEqual(noticeOf(resultText("Pearl", "stopped", "the site was down", null)), { title: "Pearl order did NOT go through", body: "the site was down. Open the Order screen." });
assert.deepEqual(noticeOf(resultText("Pearl", "placed", null, null)), { title: "Pearl order was sent automatically", body: "" });
assert.deepEqual(noticeOf("no full stop"), { title: "no full stop", body: "" });
console.log("notify ok");
