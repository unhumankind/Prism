//! Waiting items that arrive together share one notice, so an app that starts while many questions wait does not show one for each.

use prism_desktop_core::{Notice, Notifier, Waiting};

fn waiting(id: &str) -> Waiting {
    Waiting { id: id.into(), title: format!("Question {id}"), project: "exports".into(), place: format!("w/0123456789abcdef/?artifact=attention&item={id}") }
}

#[test]
fn items_that_wait_when_the_app_starts_share_one_notice() {
    let items: Vec<Waiting> = (1..=44).map(|number| waiting(&number.to_string())).collect();
    let mut notifier = Notifier::new();
    let expected = Notice {
        id: "1".into(),
        title: "44 questions wait for you".into(),
        body: "Question 1 · exports, and 43 more".into(),
        place: "w/0123456789abcdef/?artifact=attention&item=1".into(),
    };
    assert_eq!(notifier.update(&items, false), vec![expected]);
    assert_eq!(notifier.update(&items, false), vec![], "none of them notifies later");
}

#[test]
fn only_the_new_items_count() {
    let mut notifier = Notifier::new();
    notifier.update(&[waiting("a")], false);
    let notices = notifier.update(&[waiting("a"), waiting("b"), waiting("c")], false);
    assert_eq!(notices.len(), 1);
    assert_eq!((notices[0].id.as_str(), notices[0].title.as_str()), ("b", "2 questions wait for you"));
    let single = notifier.update(&[waiting("a"), waiting("b"), waiting("c"), waiting("d")], false);
    assert_eq!((single[0].id.as_str(), single[0].title.as_str()), ("d", "A question waits for you"));
}
