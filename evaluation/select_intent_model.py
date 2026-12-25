"""Compare intent representations and classifiers on the validation split only."""

from sklearn.dummy import DummyClassifier
from sklearn.feature_extraction.text import CountVectorizer, TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import make_pipeline

from backend.intents import intent_features, load_commands
from backend.nlp import features


def compare_models():
    train, validation = load_commands("train"), load_commands("validation")
    x_train, y_train = [r["text"] for r in train], [r["intent"] for r in train]
    x_val, y_val = [r["text"] for r in validation], [r["intent"] for r in validation]

    classifiers = {"majority": DummyClassifier(), "naive_bayes": MultinomialNB()}
    for c in (1, 3, 10, 30):
        classifiers[f"logistic_C{c}"] = LogisticRegression(alpha=1 / c, class_weight="balanced", max_iter=1000)

    results = []
    for words, analyzer in [("raw", features), ("masked", intent_features)]:
        for name, vectorizer in [("bow", CountVectorizer), ("tfidf", TfidfVectorizer)]:
            for classifier_name, classifier in classifiers.items():
                model = make_pipeline(vectorizer(analyzer=analyzer), classifier).fit(x_train, y_train)
                predicted = model.predict(x_val)
                results.append({
                    "words": words, "features": name, "classifier": classifier_name,
                    "accuracy": round(accuracy_score(y_val, predicted), 4),
                    "macro_f1": round(f1_score(y_val, predicted, average="macro", zero_division=0), 4),
                })
    return sorted(results, key=lambda row: -row["macro_f1"])


if __name__ == "__main__":
    for row in compare_models():
        print(row)
