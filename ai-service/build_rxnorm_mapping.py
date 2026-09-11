import csv
import json
from pathlib import Path


BASE_DIRECTORY = Path(r"C:\Users\arshe\Downloads\TWOSIDES")

TWOSIDES_FILE = BASE_DIRECTORY / "TWOSIDES.csv"
MAPPING_FILE = BASE_DIRECTORY / "rxnorm_ingredient_to_scd_mapping.json"


def main() -> None:
    mapping = json.loads(
        MAPPING_FILE.read_text(encoding="utf-8")
    )

    mapped_rows = 0
    unmapped_rows = 0
    total_rows = 0

    with TWOSIDES_FILE.open(
        "r",
        encoding="utf-8",
        newline="",
    ) as file:
        reader = csv.reader(file)

        next(reader)

        for row in reader:
            total_rows += 1

            first_ingredient = row[0].strip()
            second_ingredient = row[2].strip()

            first_mapped = bool(mapping.get(first_ingredient))
            second_mapped = bool(mapping.get(second_ingredient))

            if first_mapped and second_mapped:
                mapped_rows += 1
            else:
                unmapped_rows += 1

            if total_rows % 100_000 == 0:
                print(
                    f"Processed {total_rows:,} rows | "
                    f"Mapped: {mapped_rows:,} | "
                    f"Unmapped: {unmapped_rows:,}"
                )

    print()
    print("TWOSIDES mapping analysis finished.")
    print(f"Total rows: {total_rows:,}")
    print(f"Mapped rows: {mapped_rows:,}")
    print(f"Unmapped rows: {unmapped_rows:,}")

    if total_rows:
        mapped_percentage = mapped_rows / total_rows * 100
        print(f"Mapped percentage: {mapped_percentage:.2f}%")


if __name__ == "__main__":
    main()