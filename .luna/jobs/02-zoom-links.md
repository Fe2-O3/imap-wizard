Zoom links are cut at a dot in the passcode, and company hosts with a hyphen are missed.
Where: `src/utils/meeting-url.ts`. Reference: Mailoo eb58dc1.
Done when: `https://my-company.zoom.us/j/123?pwd=ab.cd.1` comes back whole, a full stop that ends the sentence is dropped, and lookalike hosts such as `evilzoom.us` and `zoom.us.evil.com` still do not match. Patterns must stay linear on hostile input.
