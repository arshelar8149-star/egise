import csv
import json
import os
from collections import defaultdict
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RXNORM_DIR = REPO_ROOT.parent / "EGISE-Reference" / "rrf"
RXNORM_DIR = Path(os.environ.get("RXNORM_RRF_DIR") or DEFAULT_RXNORM_DIR)

CONSO_FILE = RXNORM_DIR / "RXNCONSO.RRF"
REL_FILE = RXNORM_DIR / "RXNREL.RRF"

DEFAULT_OUTPUT_FILE = (
    REPO_ROOT
    / "backend"
    / "data"
    / "rxnorm_complete_scd_to_ingredient_mapping.json"
)
OUTPUT_FILE = Path(
    os.environ.get("RXNORM_SCD_MAPPING_OUTPUT") or DEFAULT_OUTPUT_FILE
)


def load_concepts():
    """
    Load active RXNORM concepts and build:
      AUI -> CUI
      CUI -> concept information
    """
    aui_to_cui = {}
    cui_info = {}

    with CONSO_FILE.open(
        "r",
        encoding="utf-8",
        errors="ignore",
        newline="",
    ) as file:
        reader = csv.reader(file, delimiter="|")

        for row in reader:
            if len(row) < 17:
                continue

            rxcui = row[0]
            rxaui = row[7]
            sab = row[11]
            tty = row[12]
            name = row[14]
            suppress = row[16]

            if sab != "RXNORM" or suppress != "N":
                continue

            aui_to_cui[rxaui] = rxcui

            if rxcui not in cui_info:
                cui_info[rxcui] = {
                    "tty": tty,
                    "name": name,
                }

    return aui_to_cui, cui_info


def load_relationships(aui_to_cui):
    """
    Convert RXNREL AUI/CUI relationships into CUI-to-CUI edges.

    RXNREL can contain relationships whose identifiers are AUIs.
    We resolve those AUIs through RXNCONSO before building the graph.
    """

    graph = defaultdict(set)

    relevant_relationships = {
        "has_ingredient",
        "ingredient_of",
        "has_active_ingredient",
        "active_ingredient_of",
        "has_active_moiety",
        "active_moiety_of",
        "isa",
        "inverse_isa",
    }

    relationship_count = 0

    with REL_FILE.open(
        "r",
        encoding="utf-8",
        errors="ignore",
        newline="",
    ) as file:
        reader = csv.reader(file, delimiter="|")

        for row in reader:
            if len(row) < 16:
                continue

            cui1 = row[0]
            aui1 = row[1]
            id_type_1 = row[2]

            cui2 = row[4]
            aui2 = row[5]
            id_type_2 = row[6]

            rela = row[7]

            if rela not in relevant_relationships:
                continue

            # Resolve the first endpoint.
            if id_type_1 == "AUI":
                resolved_cui1 = aui_to_cui.get(aui1)
            else:
                resolved_cui1 = cui1

            # Resolve the second endpoint.
            if id_type_2 == "AUI":
                resolved_cui2 = aui_to_cui.get(aui2)
            else:
                resolved_cui2 = cui2

            if not resolved_cui1 or not resolved_cui2:
                continue

            if resolved_cui1 == resolved_cui2:
                continue

            graph[resolved_cui1].add(resolved_cui2)
            graph[resolved_cui2].add(resolved_cui1)

            relationship_count += 1

    print(
        f"Relevant CUI relationships after AUI resolution: "
        f"{relationship_count:,}"
    )

    return graph


def build_mapping():
    print("Loading RxNorm concepts...")

    aui_to_cui, cui_info = load_concepts()

    print(
        f"Loaded {len(aui_to_cui):,} active RxNorm AUI concepts."
    )

    print("Loading RxNorm relationships...")

    graph = load_relationships(aui_to_cui)

    scd_cuis = {
        cui
        for cui, info in cui_info.items()
        if info["tty"] == "SCD"
    }

    ingredient_cuis = {
        cui
        for cui, info in cui_info.items()
        if info["tty"] == "IN"
    }

    print(f"SCD concepts: {len(scd_cuis):,}")
    print(f"Ingredient concepts: {len(ingredient_cuis):,}")

    mapping = {}

    for index, scd_cui in enumerate(
        sorted(scd_cuis),
        start=1,
    ):
        queue = [scd_cui]
        visited = set()
        found_ingredients = set()

        while queue:
            current = queue.pop()

            if current in visited:
                continue

            visited.add(current)

            if current in ingredient_cuis:
                found_ingredients.add(current)
                continue

            for neighbor in graph.get(current, set()):
                if neighbor not in visited:
                    queue.append(neighbor)

        if found_ingredients:
            mapping[scd_cui] = sorted(found_ingredients)

        if index % 1000 == 0:
            print(
                f"Processed {index:,}/{len(scd_cuis):,} "
                f"SCD concepts..."
            )

    print(
        f"SCDs with ingredient mappings: "
        f"{len(mapping):,}/{len(scd_cuis):,}"
    )

    OUTPUT_FILE.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    with OUTPUT_FILE.open(
        "w",
        encoding="utf-8",
    ) as file:
        json.dump(
            mapping,
            file,
            indent=2,
            sort_keys=True,
        )

    print(f"Mapping written to: {OUTPUT_FILE}")

    print("\nTest mappings:")

    for rxcui in [
        "12325244",
        "12324424",
        "1456254",
        "198243",
        "314229",
    ]:
        print(
            f"{rxcui}: "
            f"{mapping.get(rxcui, 'NOT FOUND')}"
        )


if __name__ == "__main__":
    build_mapping()