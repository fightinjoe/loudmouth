---
kind: record
status: current
summary: "Data guarantees for the beta: check library eviction and storage isolation on iOS, state the durability guarantees, and run a compatibility freeze with the library compatibility test."
verified: 2026-12-10
---

# Library data guarantees for the beta

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Before the beta promises testers that their phrasebooks stay available: check on a physical iPhone how iOS Safari evicts the IndexedDB library and whether a library made in Safari appears in the installed Home Screen app, state the resulting durability guarantees in the [card schema](../../card-schema.md), and adopt a compatibility freeze: from the beta's first build, the IndexedDB schema, the library backup and stored-record shapes change only with a forward migration, guarded by the [library compatibility test](../../web/library-test-data.md#library-compatibility-test) with a fixture captured at that build (`npm run library-fixture:capture`). The test and the capture tool exist in `web/app/src/__tests__/library-compat/`; the folder holds no fixture since the owner dropped the 2026-12-13 one on 2026-12-10.
- **Why:** Owner decision, 2026-12-10: Antsy Aphid is an alpha with no guarantee about testers' phrasebooks and no compatibility freeze; data guarantees belong to the beta, a future launch ([launch plan](../antsy-aphid/launch-plan.md)). The library lives only in the browser, with no server copy ([library storage](../../library-lifecycle.md#namespace-isolation-and-backup)), and WebKit's published policy can delete script-written storage of sites unused for seven days unless they are installed. Persistent storage and the install decision shipped in Antsy Aphid ([library durability](../antsy-aphid/library-durability.md)).
- **Done when:** Eviction and storage isolation are checked on a device, the card schema states the guarantees, the freeze rules are written in the beta's launch plan, and the compatibility test has a fixture for the beta's first build.
