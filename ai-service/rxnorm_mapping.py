import json
import sys
import urllib.request


RXNORM_BASE_URL = "https://rxnav.nlm.nih.gov/REST"


def get_scd_concepts(rxnorm_ingredient_id: str) -> list[dict[str, str]]:
    url = (
        f"{RXNORM_BASE_URL}/rxcui/"
        f"{rxnorm_ingredient_id}/allrelated.json"
    )

    with urllib.request.urlopen(url, timeout=30) as response:
        data = json.load(response)

    scd_concepts: list[dict[str, str]] = []

    for concept_group in data.get("allRelatedGroup", {}).get(
        "conceptGroup", []
    ):
        if concept_group.get("tty") != "SCD":
            continue

        for concept in concept_group.get("conceptProperties", []):
            scd_concepts.append(
                {
                    "rxNormCui": concept["rxcui"],
                    "name": concept["name"],
                }
            )

    return scd_concepts


if __name__ == "__main__":
    ingredient_id = sys.argv[1]

    concepts = get_scd_concepts(ingredient_id)

    print(json.dumps(concepts, indent=2))