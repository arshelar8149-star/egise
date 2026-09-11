import json
from pathlib import Path


BASE_DIRECTORY = Path(r"C:\Users\arshe\Downloads\TWOSIDES")

INPUT_FILE = BASE_DIRECTORY / "rxnorm_ingredient_to_scd_mapping.json"
OUTPUT_FILE = BASE_DIRECTORY / "rxnorm_scd_to_ingredient_mapping.json"


def main() -> None:
    ingredient_to_scd = json.loads(
        INPUT_FILE.read_text(encoding="utf-8")
    )

    scd_to_ingredients: dict[str, list[str]] = {}

    for ingredient_id, scd_concepts in ingredient_to_scd.items():
        for concept in scd_concepts:
            scd_id = concept["rxNormCui"]

            if scd_id not in scd_to_ingredients:
                scd_to_ingredients[scd_id] = []

            if ingredient_id not in scd_to_ingredients[scd_id]:
                scd_to_ingredients[scd_id].append(ingredient_id)

    OUTPUT_FILE.write_text(
        json.dumps(scd_to_ingredients, indent=2),
        encoding="utf-8",
    )

    print(
        f"Created mappings for "
        f"{len(scd_to_ingredients):,} SCD concepts."
    )
    print(f"Saved to: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()