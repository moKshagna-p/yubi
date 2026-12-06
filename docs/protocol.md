# Local mock venue protocol

Send one JSON tick per frame in well-formed UTF-8 without a byte order mark. End every frame with LF or CRLF. A raw CR is valid only as part of the CRLF terminator. The payload limit is 4,096 bytes, counted before UTF-8 decoding and excluding the terminator. A stream that exceeds the limit fails even while stdin is open.

JSON supports up to 127 nested objects and arrays, counting the outer object. Strings must decode to Unicode scalar values. Every number must convert to a finite IEEE 754 binary64 value, including numbers in extra fields and fields overwritten by duplicate keys.

Each sequential session starts at zero inventory. `seq` starts at 1 and increments by 1. `mid` is an integer from 1 to 1,000,000,000 ticks. `inventory` is the position after the reported fill and must stay within ±12 lots. Use `fill: null` for no fill or `fill: { "side": "bid" | "ask", "price": ... }` for a one-lot fill at the price quoted on that side in the previous response.

The process flushes one `{ "type": "quote", "seq": ..., "bid": ..., "ask": ... }` line per accepted tick. A `null` price disables the side. EOF between frames exits successfully. An incomplete frame at EOF or any other invalid input stops the session with exit code 1 and a diagnostic on stderr. Only quotes for preceding valid frames can reach stdout. Parity checks compare parsed quote fields, the rejection reason and the exit status.

Local recovery starts a fresh process with sequence 1, zero inventory and `fill: null`. Sequence, inventory, prior quotes and volatility history belong to the original process. Replay from the start in a fresh process if the mock venue needs to reconstruct that state.

The Rust process defaults to `withdraw-w16-b1-c3`; `--strategy incumbent` preserves the original quoting reference. Wire validation and framing are unchanged. The finalist uses the frozen training coverage and 0.5-tick fee estimate, not fees supplied by the venue. Before quoting tick t, a confirmed prior fill matures at the new mid: its signed adverse displacement is `-side * (mid[t] - mid[t-1])`, with side +1 for a bid fill and −1 for an ask fill. Only then does the policy quote using reconciled inventory and completed price moves. A null quote remains unfillable.

There are no pending-order or cancellation messages in this contract. Replacement is immediate and only the preceding quote can fill; the offline benchmark's activation/cancel delays are separate synthetic assumptions. The finalist's bounded event clock rejects sequences above 4,294,967,195 before arithmetic can overflow; restart a fresh session. This additional finalist limit does not change the incumbent's safe-integer sequence contract. Candidate per-quote latency and independent review remain outstanding; selecting a default does not pass frozen promotion gates.
