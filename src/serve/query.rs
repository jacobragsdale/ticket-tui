//! `POST /api/query`: which rows a query matches, ranked when it holds words,
//! and the facet counts the filter chips offer. The grammar is the one the
//! TUI's search box and `ticket-tui list --query` read, parsed by
//! [`crate::filter`], so a saved view means the same thing in all three.
//!
//! The rule the TUI applies on its own also applies here: finished work is
//! left out unless the page asks for it or the query names a state, and the
//! answer says how many rows that rule kept back.

use serde::{Deserialize, Serialize};

use crate::filter::{
    FilterField, FilterSet, FilterToken, MatchContext, Sentinel, WorkItemSchema, facet_values,
    parse_query,
};
use crate::model::{StateCatalog, Ticket};
use crate::search::{self, SearchDocuments};
use crate::serve::board::category_of;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest {
    pub query: String,
    #[serde(default)]
    pub show_finished: bool,
    /// Queries whose matches the page colours, each answered as a list of ids
    /// in `highlighted`, in the same order.
    #[serde(default)]
    pub highlights: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub ids: Vec<i64>,
    /// Whether `ids` is in order of how well each matched the words, rather
    /// than in no order the page should keep.
    pub ranked: bool,
    pub hidden_finished: usize,
    pub facets: Vec<FacetJson>,
    /// Each `word:value` whose word names no field, which was searched for as
    /// text instead.
    pub unknown: Vec<String>,
    /// The ids each highlight rule matches, among the rows the query matched.
    pub highlighted: Vec<Vec<i64>>,
    /// Each filter of the query as a chip: what it reads, and the query with
    /// it taken out, which is what the chip's `×` sets the text to.
    pub chips: Vec<ChipJson>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ChipJson {
    pub label: String,
    pub without: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct FacetJson {
    pub field: &'static str,
    pub label: &'static str,
    pub values: Vec<FacetValueJson>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FacetValueJson {
    pub value: String,
    pub count: usize,
    pub selected: bool,
}

/// The facets the page's chips offer, in the TUI's bar order. `id:` has none:
/// its list would be the whole database.
const FACETS: [FilterField; 10] = FilterField::BAR;

/// Runs one query over every row, ranking words over `documents`, which were
/// prepared from the same `tickets` in the same order.
#[must_use]
pub fn run(
    tickets: &[Ticket],
    documents: &SearchDocuments,
    states: &StateCatalog,
    request: &QueryRequest,
    context: &MatchContext,
) -> QueryResult {
    let parsed = parse_query::<WorkItemSchema>(&request.query);
    let hides_finished =
        !request.show_finished && parsed.filters.selected_count(FilterField::State) == 0;
    // The TUI's own rule, spelled in the grammar: leaving finished work out is
    // `state:@open`, which the facets then count under as well.
    let mut effective = parsed.filters.clone();
    if hides_finished {
        effective.insert(FilterField::State, Sentinel::Open.as_value());
    }
    let finished =
        |ticket: &Ticket| category_of(states, &ticket.work_item_type, &ticket.state).is_done();
    let mut hidden_finished = 0;
    let keep: Vec<bool> = tickets
        .iter()
        .map(|ticket| {
            if !parsed.filters.matches_in(ticket, false, context) {
                return false;
            }
            if hides_finished && finished(ticket) {
                hidden_finished += 1;
                return false;
            }
            true
        })
        .collect();
    let ranked = !parsed.fuzzy.is_empty();
    let ids: Vec<i64> = if ranked {
        search::rank_prepared(documents, &parsed.fuzzy, |index| keep[index])
            .into_iter()
            .map(|found| tickets[found.ticket_index].key.id)
            .collect()
    } else {
        tickets
            .iter()
            .zip(&keep)
            .filter(|(_, kept)| **kept)
            .map(|(ticket, _)| ticket.key.id)
            .collect()
    };
    let matched: std::collections::HashSet<i64> = ids.iter().copied().collect();
    let highlighted = request
        .highlights
        .iter()
        .map(|rule| {
            let rule = parse_query::<WorkItemSchema>(rule);
            tickets
                .iter()
                .filter(|ticket| {
                    matched.contains(&ticket.key.id)
                        && rule.filters.matches_in(ticket, false, context)
                })
                .map(|ticket| ticket.key.id)
                .collect()
        })
        .collect();
    QueryResult {
        ids,
        ranked,
        hidden_finished,
        facets: facets(tickets, &effective, context),
        unknown: unknown_fields(&parsed.fuzzy),
        highlighted,
        chips: chips(&parsed),
    }
}

fn facets(
    rows: &[Ticket],
    filters: &FilterSet<WorkItemSchema>,
    context: &MatchContext,
) -> Vec<FacetJson> {
    FACETS
        .iter()
        .map(|field| FacetJson {
            field: field.key(),
            label: field.label(),
            values: facet_values::<WorkItemSchema>(rows, filters, *field, |_| false, context)
                .into_iter()
                .map(|facet| FacetValueJson {
                    value: facet.value,
                    count: facet.count,
                    selected: facet.selected,
                })
                .collect(),
        })
        .collect()
}

/// Each filter of a query as a chip, with the query it leaves when taken out.
fn chips(parsed: &crate::filter::ParsedQuery<WorkItemSchema>) -> Vec<ChipJson> {
    parsed
        .filters
        .tokens()
        .into_iter()
        .map(|token| {
            let mut rest = parsed.filters.clone();
            match &token {
                FilterToken::Bookmarked => rest.bookmarked = false,
                FilterToken::Field { field, value } => rest.remove(*field, value),
                FilterToken::Excluded { field, value } => rest.unexclude(*field, value),
                FilterToken::Flag(flag) => rest.remove_flag(flag),
            }
            ChipJson {
                label: token.chip_label(),
                without: crate::filter::format_query(&rest, &parsed.fuzzy),
            }
        })
        .collect()
}

/// The terms that look like `word:value` but whose word names no field, as
/// the CLI warns about them.
fn unknown_fields(text: &str) -> Vec<String> {
    text.split_whitespace()
        .filter(|term| {
            term.split_once(':').is_some_and(|(word, value)| {
                !word.is_empty()
                    && word.chars().all(|c| c.is_ascii_alphabetic())
                    && !value.is_empty()
                    && !value.starts_with('/')
                    && !word.eq_ignore_ascii_case("is")
            })
        })
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket(id: i64, title: &str, state: &str) -> Ticket {
        Ticket {
            state: state.into(),
            ..Ticket::fixture(id, title)
        }
    }

    fn ask(query: &str, show_finished: bool) -> QueryResult {
        let tickets = vec![
            ticket(1, "Fix the loader", "Active"),
            ticket(2, "Loader docs", "Done"),
            ticket(3, "Settlement retry", "New"),
        ];
        let documents = SearchDocuments::prepare(&tickets);
        run(
            &tickets,
            &documents,
            &StateCatalog::default(),
            &QueryRequest {
                query: query.into(),
                show_finished,
                highlights: vec!["state:active".into()],
            },
            &MatchContext::now(),
        )
    }

    #[test]
    fn finished_work_is_left_out_and_counted_unless_asked_for() {
        let result = ask("", false);
        assert_eq!(result.ids, vec![1, 3]);
        assert_eq!(result.hidden_finished, 1);
        assert_eq!(ask("", true).ids, vec![1, 2, 3]);
        assert_eq!(
            ask("state:done", false).ids,
            vec![2],
            "a named state overrides the rule"
        );
    }

    #[test]
    fn words_rank_and_fields_narrow() {
        let result = ask("loader", true);
        assert!(result.ranked);
        assert_eq!(result.ids.len(), 2);
        assert_eq!(ask("state:active", false).ids, vec![1]);
        assert_eq!(
            ask("stat:active", false).unknown,
            vec!["stat:active".to_owned()]
        );
    }

    #[test]
    fn facets_count_what_the_rest_of_the_query_leaves() {
        let result = ask("state:active", false);
        let state = result.facets.iter().find(|f| f.field == "state").unwrap();
        let active = state.values.iter().find(|v| v.value == "Active").unwrap();
        assert!(active.selected);
        assert_eq!(active.count, 1);
        assert!(state.values.iter().any(|v| v.value == "New"));
    }
}
