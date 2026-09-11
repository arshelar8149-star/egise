import csv
from collections import defaultdict
from pathlib import Path


INPUT_FILE = Path(
    r"C:\Users\arshe\Downloads\TWOSIDES\TWOSIDES.csv"
)

OUTPUT_FILE = Path(
    r"C:\Users\arshe\Downloads\TWOSIDES\twosides_pair_summary.csv"
)


pair_data = defaultdict(
    lambda: {
        "event_count": 0,
        "conditions": set(),
        "max_prr": 0.0,
        "max_reporting_frequency": 0.0,
    }
)


with INPUT_FILE.open("r", encoding="utf-8", newline="") as file:
    reader = csv.DictReader(file)

    for row_number, row in enumerate(reader, start=1):
        first_id = row["drug_1_rxnorn_id"].strip()
        second_id = row["drug_2_rxnorm_id"].strip()

        if not first_id or not second_id:
            continue

        first_id, second_id = sorted([first_id, second_id])
        key = (first_id, second_id)

        data = pair_data[key]

        data["event_count"] += 1

        condition_id = row["condition_meddra_id"].strip()
        condition_name = row["condition_concept_name"].strip()

        if condition_id and condition_name:
            data["conditions"].add(
                f"{condition_id}:{condition_name}"
            )

        try:
            data["max_prr"] = max(
                data["max_prr"],
                float(row["PRR"]),
            )
        except (ValueError, TypeError):
            pass

        try:
            data["max_reporting_frequency"] = max(
                data["max_reporting_frequency"],
                float(row["mean_reporting_frequency"]),
            )
        except (ValueError, TypeError):
            pass

        if row_number % 1_000_000 == 0:
            print(
                f"Processed {row_number:,} rows..."
            )


with OUTPUT_FILE.open(
    "w",
    encoding="utf-8",
    newline="",
) as file:
    writer = csv.writer(file)

    writer.writerow(
        [
            "first_rxnorm_id",
            "second_rxnorm_id",
            "event_count",
            "condition_count",
            "max_prr",
            "max_reporting_frequency",
        ]
    )

    for (first_id, second_id), data in sorted(
        pair_data.items()
    ):
        writer.writerow(
            [
                first_id,
                second_id,
                data["event_count"],
                len(data["conditions"]),
                data["max_prr"],
                data["max_reporting_frequency"],
            ]
        )


print()
print(
    f"Unique drug pairs: {len(pair_data):,}"
)
print(
    f"Summary saved to: {OUTPUT_FILE}"
)