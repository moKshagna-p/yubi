use serde_json::{Value, json};
use std::{
    io::Write,
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};

fn tick(seq: u32, mid: i64, inventory: i64, fill: Value) -> Value {
    json!({"type":"tick","seq":seq,"mid":mid,"inventory":inventory,"fill":fill})
}
fn line(value: &Value) -> String {
    format!("{value}\n")
}
fn first() -> Value {
    tick(1, 1000, 0, Value::Null)
}
fn quote(seq: u32, bid: Value, ask: Value) -> Value {
    json!({"type":"quote","seq":seq,"bid":bid,"ask":ask})
}
fn run_agent(bytes: Vec<u8>) -> Output {
    run_agent_with_args(bytes, &["--strategy", "incumbent"])
}
fn run_agent_with_args(bytes: Vec<u8>, args: &[&str]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_quote-agent"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let writer = thread::spawn(move || {
        let _ = input.write_all(&bytes);
    });
    let output = child.wait_with_output().unwrap();
    writer.join().unwrap();
    output
}
fn quotes(output: &Output) -> Vec<Value> {
    String::from_utf8(output.stdout.clone())
        .unwrap()
        .lines()
        .map(|s| serde_json::from_str(s).unwrap())
        .collect()
}
fn reject(input: Vec<u8>, error: &str, expected: Vec<Value>) {
    let out = run_agent(input);
    assert_eq!(
        out.status.code(),
        Some(1),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        String::from_utf8_lossy(&out.stderr).contains(error),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(quotes(&out), expected);
}

#[test]
fn native_agent_preserves_fills_limits_and_recovery() {
    for side in ["bid", "ask"] {
        let mut frames = String::new();
        let mut inventory = 0;
        for seq in 1..=13 {
            let fill = if seq == 1 {
                Value::Null
            } else {
                inventory += if side == "bid" { 1 } else { -1 };
                json!({"side":side,"price":if side=="bid"{998}else{1002}})
            };
            // Inventory skew changes the prior quote; derive the exact preceding quote before sending its fill.
            let fill = if seq <= 2 {
                fill
            } else {
                let prev = run_agent(frames.as_bytes().to_vec());
                assert!(prev.status.success());
                let q = quotes(&prev).pop().unwrap();
                json!({"side":side,"price":q[side].clone()})
            };
            frames.push_str(&line(&tick(seq, 1000, inventory, fill)));
        }
        let out = run_agent(frames.into_bytes());
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let rows = quotes(&out);
        assert_eq!(rows.len(), 13);
        assert!(rows.last().unwrap()[side].is_null());
    }
    let out = run_agent(
        (line(&first())
            + &line(&tick(2, 999, 1, json!({"side":"bid","price":998})))
            + &line(&tick(3, 1001, 0, json!({"side":"ask","price":1001}))))
            .into_bytes(),
    );
    assert!(out.status.success());
    assert_eq!(
        quotes(&out),
        vec![
            quote(1, json!(998), json!(1002)),
            quote(2, json!(997), json!(1001)),
            quote(3, json!(998), json!(1004))
        ]
    );
    reject(
        line(&tick(2, 1000, 0, Value::Null)).into_bytes(),
        "unexpected sequence",
        vec![],
    );
    let out = run_agent(line(&first()).into_bytes());
    assert!(out.status.success());
    assert_eq!(quotes(&out), vec![quote(1, json!(998), json!(1002))]);
}

#[test]
fn native_agent_preserves_price_endpoints_and_integer_valued_json_numbers() {
    let out = run_agent(line(&tick(1, 1, 0, Value::Null)).into_bytes());
    assert!(out.status.success());
    assert_eq!(quotes(&out), vec![quote(1, Value::Null, json!(3))]);
    let out = run_agent(
        (line(&tick(1, 1_000_000_000, 0, Value::Null))
            + &line(&tick(
                2,
                1_000_000_000,
                -1,
                json!({"side":"ask","price":1_000_000_002}),
            )))
            .into_bytes(),
    );
    assert!(out.status.success());
    assert_eq!(
        quotes(&out),
        vec![
            quote(1, json!(999_999_998), json!(1_000_000_002)),
            quote(2, json!(999_999_998), json!(1_000_000_002))
        ]
    );
    let out = run_agent(
        b"{\"type\":\"tick\",\"seq\":1.0,\"mid\":1e3,\"inventory\":0.0,\"fill\":null}\n".to_vec(),
    );
    assert!(out.status.success());
    assert_eq!(quotes(&out), vec![quote(1, json!(998), json!(1002))]);
}

#[test]
fn malformed_ticks_stop_before_any_subsequent_quote() {
    let valid = tick(2, 1000, 0, Value::Null);
    let mut invalids = vec![
        Value::Null,
        json!([]),
        tick(1, 1000, 0, Value::Null),
        tick(3, 1000, 0, Value::Null),
    ];
    for (field, values) in [
        ("type", vec![Value::Null, json!("quote")]),
        (
            "seq",
            vec![
                Value::Null,
                json!(2.5),
                json!(9_007_199_254_740_992_u64),
                json!("2"),
            ],
        ),
        (
            "mid",
            vec![
                Value::Null,
                json!(0),
                json!(-1),
                json!(1000.5),
                json!(1_000_000_001),
                json!("1000"),
            ],
        ),
        (
            "inventory",
            vec![Value::Null, json!(13), json!(-13), json!(0.5), json!("0")],
        ),
    ] {
        for value in values {
            let mut t = valid.clone();
            t[field] = value;
            invalids.push(t);
        }
        let mut t = valid.clone();
        t.as_object_mut().unwrap().remove(field);
        invalids.push(t);
    }
    for t in invalids {
        reject(
            (line(&first()) + &line(&t) + &line(&valid)).into_bytes(),
            "Invalid tick",
            vec![quote(1, json!(998), json!(1002))],
        );
    }
    let invalid_fills = [
        json!([]),
        json!({"side":"buy","price":998}),
        json!({"side":"bid"}),
        json!({"side":"bid","price":"998"}),
        json!({"side":"bid","price":1002}),
        json!({"side":"bid","price":997}),
    ];
    for fill in invalid_fills {
        reject(
            (line(&first()) + &line(&tick(2, 1000, 1, fill)) + &line(&valid)).into_bytes(),
            "Fill does not match",
            vec![quote(1, json!(998), json!(1002))],
        );
    }
    let mut missing = valid.clone();
    missing.as_object_mut().unwrap().remove("fill");
    reject(
        (line(&first()) + &line(&missing)).into_bytes(),
        "Fill does not match",
        vec![quote(1, json!(998), json!(1002))],
    );
    for (inventory, fill) in [
        (0, json!({"side":"bid","price":998})),
        (1, json!({"side":"ask","price":1002})),
        (2, json!({"side":"bid","price":998})),
        (-1, Value::Null),
    ] {
        reject(
            (line(&first()) + &line(&tick(2, 1000, inventory, fill))).into_bytes(),
            "Inventory does not reconcile",
            vec![quote(1, json!(998), json!(1002))],
        );
    }
}

fn sized(seq: u32, size: usize, delimiter: &str) -> Vec<u8> {
    let raw = line(&tick(seq, 1000, 0, Value::Null));
    let raw = raw.trim_end();
    let prefix = format!("{},\"extra\":\"é", &raw[..raw.len() - 1]);
    let suffix = "\"}";
    let payload = format!(
        "{prefix}{}{suffix}{delimiter}",
        "x".repeat(size - prefix.len() - suffix.len())
    );
    payload.into_bytes()
}

#[test]
fn wire_framing_keeps_utf8_crlf_limits_and_stops_at_first_error() {
    let mut valid = sized(1, 4096, "\r\n");
    valid.extend(sized(2, 4096, "\n"));
    let out = run_agent(valid);
    assert!(out.status.success());
    assert_eq!(quotes(&out).len(), 2);
    let mut errors = vec![
        (b"{bad}\n".to_vec(), "Invalid JSON"),
        (
            (line(&tick(2, 1000, 0, Value::Null)).replace('\n', "\r")
                + &line(&tick(3, 1000, 0, Value::Null)))
                .into_bytes(),
            "Invalid frame delimiter",
        ),
        (b"\r{}\n".to_vec(), "Invalid frame delimiter"),
        (b"\xef\xbb\xbf{}\n".to_vec(), "Invalid JSON"),
        (b"{\"extra\":1e400}\n".to_vec(), "Invalid JSON"),
        (
            b"{\"extra\":{\"x\":-1e400,\"x\":1}}\n".to_vec(),
            "Invalid JSON",
        ),
        (b"{\"extra\":\"\\ud800\"}\n".to_vec(), "Invalid JSON"),
        (b"{\"extra\":\"\xff\"}\n".to_vec(), "Invalid UTF-8"),
        (sized(2, 4097, "\n"), "Frame too large"),
        (sized(2, 4097, "\r\n"), "Frame too large"),
        (sized(2, 4096, ""), "Incomplete frame"),
        (sized(2, 4096, "\r"), "Incomplete frame"),
    ];
    errors.push((
        format!("{{\"extra\":{}0{}}}\n", "[".repeat(127), "]".repeat(127)).into_bytes(),
        "Invalid JSON",
    ));
    for (invalid, error) in errors {
        let mut bytes = line(&first()).into_bytes();
        bytes.extend(invalid);
        reject(bytes, error, vec![quote(1, json!(998), json!(1002))]);
    }
}

#[test]
fn oversized_frame_is_rejected_without_waiting_for_stdin_to_close() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_quote-agent"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(&sized(1, 4097, ""))
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if Instant::now() > deadline {
            child.kill().unwrap();
            panic!("Oversized frame waited for EOF");
        }
        thread::sleep(Duration::from_millis(5));
    }
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("Frame too large"));
}

#[test]
fn empty_input_and_large_batched_stream_close_cleanly() {
    let out = run_agent(vec![]);
    assert!(out.status.success());
    assert!(out.stdout.is_empty());
    let bytes = (1..=3000)
        .map(|seq| line(&tick(seq, 1000, 0, Value::Null)))
        .collect::<String>()
        .into_bytes();
    let out = run_agent(bytes);
    assert!(out.status.success());
    let rows = quotes(&out);
    assert_eq!(rows.len(), 3000);
    for (seq, row) in rows.iter().enumerate() {
        assert_eq!(*row, quote(seq as u32 + 1, json!(998), json!(1002)));
    }
}

fn close(actual: &Value, expected: &Value) {
    match (actual, expected) {
        (Value::Number(a), Value::Number(b)) => assert!(
            (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-10,
            "{actual} != {expected}"
        ),
        (Value::Array(a), Value::Array(b)) => {
            assert_eq!(a.len(), b.len());
            for (a, b) in a.iter().zip(b) {
                close(a, b);
            }
        }
        (Value::Object(a), Value::Object(b)) => {
            assert_eq!(a.len(), b.len());
            for (k, v) in b {
                close(&a[k], v);
            }
        }
        _ => assert_eq!(actual, expected),
    }
}

#[test]
fn native_benchmark_preserves_all_held_out_reference_rows() {
    let out = Command::new(env!("CARGO_BIN_EXE_market-benchmark"))
        .args(["--reference", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let mut actual: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(actual["durationMs"].as_f64().unwrap() > 0.0);
    actual.as_object_mut().unwrap().remove("durationMs");
    let expected: Value =
        serde_json::from_str(include_str!("fixtures/held-out-benchmark.json")).unwrap();
    close(&actual, &expected);
    let out = Command::new(env!("CARGO_BIN_EXE_market-benchmark"))
        .arg("--reference")
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("seeds 5000-5999"));
    assert!(text.contains("22000 replays"));
    assert!(text.contains("Toxic flow"));
    let normalized = text
        .lines()
        .filter(|line| !line.contains("replays in"))
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n");
    assert_eq!(
        normalized,
        include_str!("fixtures/held-out-benchmark.txt").trim_end()
    );
    assert!(
        !Command::new(env!("CARGO_BIN_EXE_market-benchmark"))
            .arg("--unknown")
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[test]
fn default_native_candidate_matches_causal_zero_delay_execution() {
    use quote_agent::{
        domain::{
            execution::{ExecutionConfig, run_execution},
            policy::PolicyState,
            strategy::{PRIMARY_EXECUTION, Strategy},
        },
        replay::{DEFAULT_MARKET, SCENARIOS, generate_path},
    };
    let mut withdrawals = 0;
    let mut fills = 0;
    for mode in SCENARIOS {
        for seed in [0, 42, 5000, u32::MAX] {
            let path = generate_path(seed, mode, DEFAULT_MARKET, 360);
            let result = run_execution(
                &path,
                &ExecutionConfig {
                    activation_delay: 0,
                    cancel_delay: 0,
                    ..PRIMARY_EXECUTION
                },
                &mut PolicyState::new(Strategy::default().policy(), 2).unwrap(),
            )
            .unwrap();
            let mut input = String::new();
            let mut expected = Vec::new();
            for (i, event) in path.iter().enumerate() {
                let inventory = if i == 0 {
                    0
                } else {
                    result.points[i - 1].inventory
                };
                let fill = result.fills.iter().find(|f| f.event == i as u32).map_or(
                    Value::Null,
                    |f| json!({"side":if f.side == 1 {"bid"} else {"ask"}, "price": f.price}),
                );
                input.push_str(&line(&tick(i as u32 + 1, event.mid, inventory, fill)));
                let distances = result.points[i].quoted;
                let bid = distances[0]
                    .map(|d| event.mid - d)
                    .filter(|&p| p > 0 && inventory < 12);
                let ask = distances[1]
                    .map(|d| event.mid + d)
                    .filter(|_| inventory > -12);
                expected.push(quote(i as u32 + 1, json!(bid), json!(ask)));
            }
            let output = run_agent_with_args(input.as_bytes().to_vec(), &[]);
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(quotes(&output), expected, "seed {seed}, mode {mode:?}");
            let explicit =
                run_agent_with_args(input.into_bytes(), &["--strategy", "withdraw-w16-b1-c3"]);
            assert!(explicit.status.success());
            assert_eq!(quotes(&explicit), expected);
            withdrawals += result.withdrawn_sides;
            fills += result.fill_count;
        }
    }
    assert!(withdrawals > 0 && fills > 16);
    let output = run_agent_with_args(line(&first()).into_bytes(), &[]);
    assert_eq!(quotes(&output), vec![quote(1, json!(996), json!(1004))]);
    for invalid in [
        tick(3, 1000, 0, Value::Null),
        tick(2, 1000, 1, Value::Null),
        tick(2, 1000, 1, json!({"side":"bid","price":998})),
    ] {
        let output = run_agent_with_args((line(&first()) + &line(&invalid)).into_bytes(), &[]);
        assert!(!output.status.success());
        assert_eq!(quotes(&output).len(), 1);
    }
    assert!(
        !run_agent_with_args(vec![], &["--strategy", "invalid"])
            .status
            .success()
    );
}

#[test]
fn selected_benchmark_defaults_to_exact_frozen_policy_and_execution() {
    use quote_agent::domain::strategy::{Strategy, benchmark};
    use quote_agent::replay::{DEFAULT_MARKET, Scenario};
    let out = Command::new(env!("CARGO_BIN_EXE_market-benchmark"))
        .arg("--json")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["method"]["strategy"], "withdraw-w16-b1-c3");
    assert_eq!(report["method"]["promotionGatesPassed"], false);
    assert_eq!(
        report["method"]["execution"],
        json!({"feeQuarters":2,"closeTicks":2,"activationDelay":1,"cancelDelay":1})
    );
    let expected = serde_json::to_value(
        benchmark(
            5000,
            1000,
            Scenario::Mixed,
            DEFAULT_MARKET,
            4,
            Strategy::Finalist,
        )
        .unwrap(),
    )
    .unwrap();
    let actual = &report["rows"][0]["best"];
    for side in ["adaptive", "baseline"] {
        for field in ["mean", "sd", "worst", "maxDrawdown", "meanDrawdown"] {
            assert_eq!(
                actual[side][field].as_f64().unwrap(),
                expected[side][field].as_f64().unwrap() / 4.0
            );
        }
        assert_eq!(actual[side]["ratio"], expected[side]["ratio"]);
    }
    let out = Command::new(env!("CARGO_BIN_EXE_market-benchmark"))
        .args(["--strategy", "incumbent", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let reference: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(reference["method"]["strategy"], "incumbent");
    assert_eq!(reference["rows"][0]["best"]["baseline"], actual["baseline"]);
    assert_ne!(reference["rows"][0]["best"]["adaptive"], actual["adaptive"]);
}
