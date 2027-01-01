Reply-all mails the account itself when its address is written in another letter case.
Where: `src/services/smtp.service.ts`, the `options.replyAll` block (`addr.address !== account.email`).
Reference: Mailoo 1a85408 (only the reply-all part; Reply-To, Bcc and refused recipients are already here).
Done when: our own address is left out of To and Cc in any case, and a person who is in both To and Cc, or is also the reply target, is mailed once. Keep the first spelling seen. If the only recipient left is ourselves (replying to our own mail), the reply must still have a recipient, as today.
