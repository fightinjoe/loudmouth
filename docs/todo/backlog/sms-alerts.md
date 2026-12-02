---
kind: record
status: current
summary: "Send the API protection alerts to an SMS channel as well as email, after Launch: Busy Beetle."
verified: 2026-12-02
---

# SMS alerts for API protection

Part of the [backlog](../backlog.md).

- **What:** Let `api/scripts/provision-protection-monitoring.js` attach extra notification channels, such as the owner's SMS channel, to the admission alert policies, and keep them when the script runs again. The cloud-invoice budget alert keeps the email channel. Decide which alerts also go to SMS, and receive a test SMS in each environment.
- **Why:** Owner request, 2026-12-02: SMS alerts wait until after Launch: Busy Beetle. On 2026-12-02 the owner added an SMS channel in the staging project next to the confirmed email channel. The provisioning script sets every alert policy's `notificationChannels` to the one email channel in `MONITOR_NOTIFICATION_CHANNEL`, which must be email because Cloud Billing budgets notify only email channels ([monitoring](../../api/environment-setup.md#monitoring-alerts-and-invoice-budget)), so a channel added by hand in the console is removed at the next run.
- **Open questions:** Which alerts go to SMS: all of them, or only the ones that need action at once (overshoot, ledger failure, stale or uncertain reservations).
- **Done when:** Provisioning accepts the extra channels, a second run keeps them, a test alert reaches the SMS channel in staging and production, and [monitoring](../../api/environment-setup.md#monitoring-alerts-and-invoice-budget) describes the setting.
