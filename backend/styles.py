"""Style and occasion words, with the catalog garments that suit them, best first."""

STYLES = {
    "formal": ("formal|formally|elegant|smart|classy|business|work|office|interview|meeting",
               ("tailored-trench", "silk-blouse", "floral-dress")),
    "party": ("party|wedding|dinner|evening|date|celebration|festive",
              ("floral-dress", "silk-blouse", "tailored-trench")),
    "casual": ("casual|everyday|simple|basic|comfortable|comfy|weekend",
               ("cyber-tee", "charcoal-hoodie", "indigo-denim")),
    "sporty": ("sporty|sport|sports|gym|workout|athletic|training",
               ("charcoal-hoodie", "cyber-tee", "varsity-bomber")),
    "street": ("street|streetwear|urban|cool|trendy",
               ("varsity-bomber", "charcoal-hoodie", "indigo-denim")),
    "warm": ("warm|cozy|winter|cold|chilly",
             ("charcoal-hoodie", "varsity-bomber", "tailored-trench")),
    "summer": ("summer|beach|sunny|warm weather|hot weather",
               ("cyber-tee", "floral-dress", "techwear-vest")),
    "outdoor": ("outdoor|outdoors|hiking|travel|camping|practical",
                ("techwear-vest", "indigo-denim", "charcoal-hoodie")),
}

STYLE_PHRASES = {
    tuple(phrase.split()): style
    for style, (phrases, _) in STYLES.items() for phrase in phrases.split("|")
}


def find_styles(parsed):
    """Return style matches as (start, end, style, negated) token spans."""
    words = [token["word"] for token in parsed["tokens"]]
    # The parser query has one item per token and hides negated words behind "|".
    query = parsed["query"].split()
    attributes = {i for m in parsed["matches"] for i in range(m["start_token"], m["end_token"])}
    styles = []
    i = 0
    while i < len(words):
        for phrase in sorted(STYLE_PHRASES, key=len, reverse=True):
            end = i + len(phrase)
            if tuple(words[i:end]) == phrase and i not in attributes:
                styles.append((i, end, STYLE_PHRASES[phrase], query[i] == "|"))
                i = end
                break
        else:
            i += 1
    return styles
