"""Supported garment vocabulary and retrieval descriptors."""

TYPE_ALIASES = {
    "charcoal-hoodie": "hoodie|sweatshirt",
    "indigo-denim": "denim jacket|jean jacket|jacket|coat",
    "varsity-bomber": "bomber jacket|bomber|varsity jacket",
    "tailored-trench": "blazer|trench coat|tailored coat",
    "techwear-vest": "vest|gilet",
    "floral-dress": "dress|gown",
    "silk-blouse": "blouse|button down|dress shirt|shirt",
    "cyber-tee": "t shirt|tee|top",
}

# These broad original aliases remain fallbacks when no more specific evidence exists.
BROAD_TYPES = {"jacket", "coat", "shirt", "top"}
TYPE_LABELS = {
    "charcoal-hoodie": "Hoodie", "indigo-denim": "Denim Jacket",
    "varsity-bomber": "Bomber Jacket", "tailored-trench": "Blazer",
    "techwear-vest": "Vest", "floral-dress": "Dress",
    "silk-blouse": "Blouse", "cyber-tee": "Tee",
}
BROAD_LABELS = {"jacket": "Jacket", "coat": "Jacket", "shirt": "Shirt", "top": "Tee"}

COLORS = {
    "light blue|sky blue": ("Sky Blue", "#78b9e8"),
    "navy blue|navy": ("Navy", "#23395b"),
    "forest green|dark green": ("Forest Green", "#285943"),
    "emerald green|emerald": ("Emerald", "#16845b"),
    "mint green|mint": ("Mint", "#8acdb0"),
    "olive green|olive": ("Olive", "#77733c"),
    "burgundy|maroon": ("Burgundy", "#782f40"),
    "hot pink|fuchsia": ("Fuchsia", "#d9468f"),
    "blush": ("Blush", "#e8a9b5"), "terracotta": ("Terracotta", "#b84f39"),
    "charcoal": ("Charcoal", "#343944"), "cream|ivory": ("Ivory", "#eee8d8"),
    "beige": ("Beige", "#c9b895"), "camel": ("Camel", "#c49b6c"),
    "orange": ("Orange", "#e77b36"), "yellow": ("Yellow", "#e5c441"),
    "gold": ("Gold", "#d2a443"), "green": ("Green", "#3e8b57"),
    "teal": ("Teal", "#238b8b"), "cyan": ("Cyan", "#26b9c4"),
    "blue": ("Blue", "#426fa8"), "purple": ("Purple", "#8055a5"),
    "lavender": ("Lavender", "#a99bd1"), "pink": ("Pink", "#d9799c"),
    "red": ("Red", "#c94343"), "brown": ("Brown", "#79543b"),
    "black": ("Black", "#20232a"), "white": ("White", "#f2f1ec"),
    "gray|grey": ("Gray", "#858a93"),
}

FABRICS = {
    "denim|jean": ("Denim", "denim"), "silk|satin": ("Silk", "silk"),
    "fleece": ("Fleece", "fleece"), "wool": ("Wool", "wool"),
    "chiffon": ("Chiffon", "chiffon"), "ripstop": ("Ripstop", "ripstop"),
    "linen|cotton": ("Cotton", "cotton"),
}

PATTERNS = {
    "stripe|striped|pinstripe": ("Striped", "stripes"),
    "dot|dotted|polka|polka dot": ("Dotted", "dots"),
    "check|checked|plaid|tartan": ("Checked", "checks"),
    "plain|solid|unpatterned": ("Plain", "plain"),
}

FITS = {
    "oversize|oversized|baggy|relaxed": ("Oversized", "oversized"),
    "crop|cropped": ("Cropped", "cropped"),
    "longline|long line": ("Longline", "longline"),
}

UNSUPPORTED_TYPES = (
    "pants", "trouser", "shorts", "skirt", "shoe", "boot", "hat", "scarf",
    "jeans", "sneaker", "sandal", "sock", "glove", "belt", "swimsuit",
    "jumpsuit", "romper", "bag", "handbag", "suitcase", "underwear", "bra",
    "cardigan", "sweater", "camisole", "tank top", "poncho", "overalls", "tracksuit", "leggings",
    "necktie", "beanie", "cap", "pyjama", "pajama", "watch",
)
UNSUPPORTED_MODIFIERS = (
    "velvet", "polyester", "leather", "cashmere", "suede", "lace",
    "camouflage", "animal print", "leopard print", "floral print",
)

# Each phrase is separated before n-grams are constructed. These describe
# silhouettes, allowing a match even if the query contains no exact type alias.
DESCRIPTORS = {
    "cyber-tee": "short sleeve|crew neck|round neck|casual top|pullover top|graphic tee",
    "charcoal-hoodie": "hooded pullover|hooded top|hood drawstring|kangaroo pocket|long sleeve|hood",
    "indigo-denim": "button front jacket|chest pocket|collared jacket|trucker jacket|structured coat|long sleeve",
    "silk-blouse": "button front shirt|collared shirt|flowing top|dress shirt|soft drape|long sleeve",
    "varsity-bomber": "ribbed cuff|ribbed hem|flight jacket|baseball jacket|athletic jacket|zip front|long sleeve",
    "floral-dress": "a line|midi|flowing hem|flared hem|one piece|evening wear|hem flare",
    "tailored-trench": "tailored jacket|notch lapel|double breasted|formal coat|lapel|structured coat|long sleeve",
    "techwear-vest": "sleeveless layer|sleeveless outerwear|utility pocket|utility layer|buckle|sleeveless jacket",
}

WORD_FORMS = {
    "tshirt": "t shirt", "tshirts": "t shirt", "tees": "tee", "shirts": "shirt",
    "hoodies": "hoodie", "sweatshirts": "sweatshirt", "jackets": "jacket", "coats": "coat",
    "bombers": "bomber", "blazers": "blazer", "vests": "vest", "gilets": "gilet",
    "dresses": "dress", "gowns": "gown", "blouses": "blouse", "tops": "top",
    "trousers": "trouser", "skirts": "skirt", "shoes": "shoe", "boots": "boot",
    "hats": "hat", "scarves": "scarf", "sneakers": "sneaker", "sandals": "sandal",
    "socks": "sock", "gloves": "glove", "belts": "belt", "bags": "bag",
    "handbags": "handbag", "swimsuits": "swimsuit", "jumpsuits": "jumpsuit",
    "rompers": "romper", "bras": "bra", "cardigans": "cardigan", "sweaters": "sweater",
    "camisoles": "camisole", "ponchos": "poncho", "tracksuits": "tracksuit",
    "stripes": "stripe", "pinstripes": "pinstripe",
    "dots": "dot", "checks": "check", "sleeves": "sleeve", "sleeved": "sleeve",
    "neckties": "necktie", "beanies": "beanie", "caps": "cap", "pyjamas": "pyjama",
    "pajamas": "pajama", "watches": "watch",
    "pockets": "pocket", "cuffs": "cuff", "lapels": "lapel", "buckles": "buckle",
    "drawstrings": "drawstring", "necks": "neck", "hems": "hem",
}
