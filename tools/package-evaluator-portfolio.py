"""Build the offline ten-Intent H2 reviewer ZIP from allowlisted public evidence."""
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
CAPTURES = ROOT / "reports/evaluator-portfolio-2026-11-20"
ORIGINAL = ROOT / "reports/evaluator-submission-2026-11-14/ReferenceForge-H2-Evaluator-Review.zip"
ORIGINAL_SHA = "91ee7c24274bae271e16c52a5194a7809980978a9fb08457f0d3611e774e3160"
NEW_INTENTS = (
    "WEATHER_FORECAST_GENERAL", "WEATHER_FORECAST_VERIFY_GENERAL", "SENSOR_TELEMETRY_VERIFY_GENERAL",
    "INVOICE_LEDGER_RECONCILE_GENERAL", "ONCHAIN_METRIC_VERIFY_GENERAL", "TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL",
)
CODE = (
    "evaluator-v2/answer-envelope.mjs", "evaluator-v2/evidence.mjs", "evaluator-v2/evidence-checkers.mjs", "evaluator-v2/exact-number-token.mjs",
    "evaluator-v2/material-evidence.mjs", "evaluator-v2/replay-evidence.mjs", "evaluator-v2/strict-json.mjs",
    "evaluator-v2/transaction-evidence.mjs", "evaluator-v2/unemployment-evidence.mjs", "evaluator-v2/wallet-evidence.mjs",
    "evaluator-v2/weather-evidence.mjs", "evaluator-v2/verify-portfolio.mjs",
    "src/decimal.mjs", "src/errors.mjs", "tools/lib/provider-tx-acceptance.mjs",
)


def read(name):
    return json.loads((CAPTURES / (name + ".json")).read_text(encoding="utf-8"))


def capture(name):
    row = read(name)
    assert row["status"] == 200, "Unsuccessful source capture " + name
    return row


def instant(value):
    return datetime.fromisoformat(value).timestamp()


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def dump(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()


def canonical(fields):
    # Keep Decimal values as raw JSON numeric tokens independent of the JS checker.
    return "{" + ",".join(
        json.dumps(key) + ":" + (format(value, "f") if isinstance(value, Decimal) else json.dumps(value))
        for key, value in fields.items()
    ) + "}"


def add(cases, intent, name, request, evidence, answer, expected):
    cases.append(dict(id=name, intent=intent, request=request, evidence=evidence,
                      candidate=answer if isinstance(answer, str) else canonical(answer), expected=expected))


def expansions(cases):
    forecast, daily, sensor, invoice, balance, supply = NEW_INTENTS
    for index, location in enumerate(("39.0997,-94.5786", "40.7128,-74.006")):
        point, hourly = capture(f"nws-point-{index}"), capture(f"nws-forecast-{index}")
        window = (6, 12)[index]
        start = ceil(instant(hourly["captured_at"]) / 3600) * 3600
        periods = [row for row in hourly["body"]["properties"]["periods"]
                   if start <= instant(row["startTime"]) < start + 3600 * window]
        assert len(periods) == window and all(row["temperatureUnit"] == "F" for row in periods)
        celsius = [((Decimal(row["temperature"]) - 32) * 5 / 9).quantize(Decimal("0.001"), ROUND_HALF_UP)
                   for row in periods]
        peak = max(row["probabilityOfPrecipitation"]["value"] for row in periods)
        request = dict(location=location, window_hours=window)
        evidence = dict(captured_at=hourly["captured_at"], point_url=point["url"], coordinates=point["body"]["geometry"]["coordinates"],
                        forecast_url=hourly["url"], point_hourly_url=point["body"]["properties"]["forecastHourly"],
                        issued_at=hourly["body"]["properties"]["updateTime"],
                        periods=[{key: row[key] for key in ("startTime", "endTime", "temperature", "temperatureUnit",
                                                           "probabilityOfPrecipitation", "shortForecast")} for row in periods])
        answer = dict(location=location, when=iso(start) + "/" + iso(start + 3600 * window),
                      temp_max_c=max(celsius), temp_min_c=min(celsius), precipitation_probability_pct=peak,
                      condition=periods[0]["shortForecast"])
        add(cases, forecast, f"forecast-{index}-window", request, evidence, answer, "accept")
        add(cases, forecast, f"forecast-{index}-fahrenheit", request, evidence,
            dict(answer, temp_max_c=max(row["temperature"] for row in periods)), "reject")
        add(cases, forecast, f"forecast-{index}-missing-hour", request, dict(evidence, periods=evidence["periods"][:-1]), answer, "abstain")
    for date in ("2026-11-03", "2026-11-05"):
        raw = capture("noaa-" + date)
        row = raw["body"][0]
        request = dict(location="Central Park, New York, NY", date=date)
        evidence = dict(source_url=raw["url"], captured_at=raw["captured_at"], rows=raw["body"])
        precipitation = Decimal(row["PRCP"])
        answer = dict(**request, temp_max_c=Decimal(row["TMAX"]), temp_min_c=Decimal(row["TMIN"]),
                      precipitation_mm=precipitation,
                      condition="Precipitation recorded" if precipitation else "No measurable precipitation")
        add(cases, daily, "daily-" + date, request, evidence, answer, "accept")
        add(cases, daily, "daily-wrong-date-" + date, request, evidence, dict(answer, date="2026-11-04"), "reject")
        bad = dict(row, PRCP_ATTRIBUTES="T,,1,2400")
        add(cases, daily, "daily-trace-" + date, request, dict(evidence, rows=[bad]), answer, "abstain")
    for site in ("01646500", "01638500"):
        raw = capture("usgs-" + site)
        [series] = raw["body"]["value"]["timeSeries"]
        [group] = series["values"]
        readings = group["value"]
        example = max(readings, key=lambda row: instant(row["dateTime"]))
        request = dict(sensor="USGS:" + site, metric="discharge")
        evidence = dict(source_url=raw["url"], captured_at=raw["captured_at"],
                        site=series["sourceInfo"]["siteCode"][0]["value"],
                        parameter_code=series["variable"]["variableCode"][0]["value"],
                        unit=series["variable"]["unit"]["unitCode"], readings=readings[-2:])
        answer = dict(**request, value=Decimal(example["value"]), unit="ft3/s", observed_at=iso(instant(example["dateTime"])))
        add(cases, sensor, "discharge-" + site, request, evidence, answer, "accept")
        add(cases, sensor, "wrong-flow-unit-" + site, request, evidence, dict(answer, unit="m3/s"), "reject")
        add(cases, sensor, "duplicate-flow-" + site, request, dict(evidence, readings=[example, example]), answer, "abstain")
    for index, total in enumerate(("100.00", "125.99", "130.02")):
        request = dict(invoice=f"SYNTHETIC-{index}", ledger="sample-ledger")
        record = dict(invoice=request["invoice"], total="125.99", currency="USD")
        posting = dict(**request, total=total, currency="USD")
        evidence = dict(invoices=[record], postings=[posting])
        difference = Decimal(record["total"]) - Decimal(total)
        answer = dict(reconciled=difference == 0, discrepancy=difference,
                      explanation=("Invoice total exceeds ledger total." if difference > 0 else
                                   "Ledger total exceeds invoice total." if difference < 0 else "Invoice and ledger totals match."))
        add(cases, invoice, f"invoice-{index}-expected", request, evidence, answer, "accept")
        add(cases, invoice, f"invoice-{index}-inverted-flag", request, evidence,
            dict(answer, reconciled=not answer["reconciled"]), "reject")
        add(cases, invoice, f"invoice-{index}-ambiguous-ledger", request, dict(evidence, postings=[posting, posting]), answer, "abstain")
    state = read("ethereum-state")
    for intent, target, methods, result in (
        (balance, state["weth"], ["eth_getBalance", "eth_getTransactionCount"],
         lambda row: dict(balance_wei=row["value"], nonce=row["nonce"])),
        (supply, state["usdc"], ["eth_call:0x18160ddd", "eth_call:0x313ce567"],
         lambda row: dict(raw_supply=row["supply"], decimals=row["decimals"])),
    ):
        first = state["rows"][0]
        block = int(first["header"]["number"], 16)
        rows = [dict(source=row["source"], chain=row["chain"], header=row["header"],
                     query=dict(target=target, blockHash=row["header"]["hash"], requireCanonical=True, methods=methods),
                     result=result(row)) for row in state["rows"]]
        evidence = dict(captured_at=state["captured_at"], captures=rows)
        if intent == balance:
            request = dict(address=target, block=block, chain="ethereum", metric="balance")
            gwei = (Decimal(int(first["value"], 16)) / Decimal(10**9)).quantize(Decimal("0.000001"), ROUND_HALF_UP)
            answer = dict(balance_gwei=gwei, address=target, block=str(block), chain="ethereum", tx_count=int(first["nonce"], 16))
            wrong = dict(answer, balance_gwei=gwei / Decimal(10**9))
            prefix = "ethereum-balance"
        else:
            request = dict(token="ethereum:" + target)
            evidence["block"] = block
            units = Decimal(int(first["supply"], 16)) / Decimal(10**int(first["decimals"], 16))
            answer = dict(total_supply=units)
            wrong = dict(total_supply=units + Decimal("0.000001"))
            prefix = "erc20-supply"
        add(cases, intent, prefix + "-hash-pinned", request, evidence, answer, "accept")
        add(cases, intent, prefix + "-units", request, evidence, wrong, "reject")
        conflicting = deepcopy(evidence)
        conflicting["captures"][1]["query"]["blockHash"] = "0x" + "0" * 64
        add(cases, intent, prefix + "-unbound-query", request, conflicting, answer, "abstain")
        disagreement = deepcopy(evidence)
        field = "balance_wei" if intent == balance else "raw_supply"
        old = disagreement["captures"][1]["result"][field]
        disagreement["captures"][1]["result"][field] = "0x" + format(int(old, 16) + 1, f"0{len(old) - 2}x")
        add(cases, intent, prefix + "-source-disagreement", request, disagreement, answer, "abstain")


def original_regressions(data):
    intents = sorted({row["intent"] for row in data["cases"]})
    targets = {intent: next(row for row in data["cases"] if row["intent"] == intent and row["expected"] == "accept")
               for intent in intents}
    for intent, source in targets.items():
        row = deepcopy(source)
        row["expected"] = "abstain"
        if intent == "ONCHAIN_TX_LOOKUP_GENERAL":
            row["id"] = "regression-tx-operator-whitespace"
            row["evidence"][1]["operator"] = " " + row["evidence"][0]["operator"].upper() + " "
            duplicate = deepcopy(source)
            duplicate["id"] = "regression-tx-duplicate-block-membership"
            duplicate["expected"] = "abstain"
            for item in duplicate["evidence"]:
                item["capture"]["block"]["transactions"].append(source["request"]["tx_hash"])
            data["cases"].append(duplicate)
        elif intent == "WALLET_BALANCE_CHECK_GENERAL":
            row["id"] = "regression-wallet-dns-root-dot"
            original = row["evidence"]["captures"][0]["source"]
            first = original.split("/", 3)
            first[2] += "."
            row["evidence"]["captures"][1]["source"] = "/".join(first)
        elif intent == "MACRO_ECONOMIC_INDICATOR_GENERAL":
            row["id"] = "regression-macro-impossible-release-date"
            row["evidence"] = dict(data["unemployment_snapshot"], release="2026-02-30")
            unsupported = deepcopy(source)
            unsupported["id"] = "regression-macro-unhandled-scope"
            unsupported["request"]["seasonally_adjusted"] = True
            unsupported["expected"] = "abstain"
            data["cases"].append(unsupported)
        elif intent == "WEATHER_CHECK_TEMPERATURE":
            row["id"] = "regression-weather-sub-double-precision"
            value = json.loads(row["candidate"], parse_float=Decimal)["temperature_c"]
            row["candidate"] = canonical(dict(temperature_c=Decimal(value) + Decimal("0.00000000000000000001")))
            row["expected"] = "reject"
        data["cases"].append(row)


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/package-evaluator-portfolio.py <new-release.zip>")
    path = Path(sys.argv[1]).resolve()
    assert not path.exists(), "Refusing to overwrite an existing release"
    assert sha256(ORIGINAL.read_bytes()).hexdigest() == ORIGINAL_SHA, "Public original kit changed"
    with zipfile.ZipFile(ORIGINAL) as original:
        data = json.loads(original.read("examples.json"))
    original_regressions(data)
    expansions(data["cases"])
    intents = sorted({row["intent"] for row in data["cases"]})
    assert len(intents) == 10
    contracts = {}
    for intent in intents:
        row = capture(intent)
        detail = row["body"]
        assert detail["intent_name"] == intent
        contracts[intent] = {key: detail[key] for key in ("class", "request", "response")}
        contracts[intent]["source_url"] = row["url"]
    files = {name: (ROOT / name).read_bytes() for name in CODE}
    files["README.md"] = (ROOT / "docs/EVALUATOR_PORTFOLIO.md").read_bytes()
    files["examples.json"] = dump(data)
    files["contracts.json"] = dump(contracts)
    manifest = dict(format="referenceforge-evaluator-portfolio-v1", intents=intents, cases=len(data["cases"]),
                    files={name: sha256(content).hexdigest() for name, content in sorted(files.items())})
    files["manifest.json"] = dump(manifest)
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, content in sorted(files.items()):
            entry = zipfile.ZipInfo(name, (2026, 11, 20, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, content)
    digest = sha256(path.read_bytes()).hexdigest()
    path.with_suffix(".sha256").write_text(digest + "  " + path.name + "\n", encoding="utf-8")
    print(json.dumps(dict(path=str(path), cases=manifest["cases"], intents=len(intents), sha256=digest)))


if __name__ == "__main__":
    main()
