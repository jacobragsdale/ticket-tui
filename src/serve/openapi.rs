//! The OpenAPI document `serve` publishes at `/api/openapi.json`, which the
//! page's client is generated from (`ui/openapi.json` is a copy, held to this
//! one by a test). `scripts/serve_openapi.py` writes it; edit that, not the
//! JSON. The tests below hold every answer the server builds to the schema
//! the document gives it, so the two cannot drift apart.

pub const DOCUMENT: &str = include_str!("openapi.json");

#[cfg(test)]
pub mod tests {
    use serde_json::Value;

    use super::DOCUMENT;

    fn schemas() -> Value {
        let document: Value = serde_json::from_str(DOCUMENT).unwrap();
        document["components"]["schemas"].clone()
    }

    /// Every key `value` carries is a property of `schema`, and every
    /// required property is there, recursing through objects, arrays and
    /// references.
    pub fn conforms(value: &Value, schema: &Value, all: &Value, at: &str) {
        if let Some(reference) = schema["$ref"].as_str() {
            let name = reference.rsplit('/').next().unwrap();
            return conforms(value, &all[name], all, at);
        }
        if let Some(options) = schema["anyOf"].as_array() {
            if value.is_null() {
                return;
            }
            let option = options.iter().find(|o| o["type"] != "null").unwrap();
            return conforms(value, option, all, at);
        }
        if let Some(choices) = schema["enum"].as_array() {
            assert!(
                choices.contains(value),
                "{at}: {value} is not one of {choices:?}"
            );
            return;
        }
        match value {
            Value::Object(fields) => {
                let properties = schema["properties"]
                    .as_object()
                    .unwrap_or_else(|| panic!("{at}: no properties"));
                for (key, field) in fields {
                    let property = properties
                        .get(key)
                        .unwrap_or_else(|| panic!("{at}.{key} is not in the document"));
                    conforms(field, property, all, &format!("{at}.{key}"));
                }
                for required in schema["required"].as_array().into_iter().flatten() {
                    let name = required.as_str().unwrap();
                    assert!(
                        fields.contains_key(name),
                        "{at}.{name} is required but missing"
                    );
                }
            }
            Value::Array(items) => {
                for (index, item) in items.iter().enumerate() {
                    conforms(item, &schema["items"], all, &format!("{at}[{index}]"));
                }
            }
            _ => {}
        }
    }

    #[test]
    fn the_page_copy_of_the_document_is_this_one() {
        let copy = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/ui/openapi.json"))
            .expect("ui/openapi.json");
        assert_eq!(
            copy, DOCUMENT,
            "ui/openapi.json is behind: run scripts/serve_openapi.py, then vp run client-pull in ui/"
        );
    }

    /// Asserts `value` is the shape the document gives `schema`.
    pub fn check(value: &Value, schema: &str) {
        let all = schemas();
        conforms(value, &all[schema], &all, schema);
    }
}
