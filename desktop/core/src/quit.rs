//! The answer to a platform that asked the app to quit and holds its own work until it hears one, as macOS holds a log-out.

use crate::{asks_to_quit, Effect};

/// What follows for the platform's request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuitAnswer {
    /// The app is done, so the platform ends it and goes on.
    Go,
    /// The person is asked about running sessions first, so the platform calls its request off.
    Stay,
    /// The server stopped by itself while the request waited, so the shell has nothing left to close: it gets the request again.
    AskAgain,
}

/// Whether a request of the platform waits, and which effect of the shell answers it.
#[derive(Debug, Default)]
pub struct PendingQuit {
    waits: bool,
}

impl PendingQuit {
    /// The platform asked, and the shell gets [`crate::Event::PlatformQuit`].
    pub fn asked(&mut self) {
        self.waits = true;
    }

    /// The answer that an effect gives to a request that waits, once.
    pub fn answer(&mut self, effect: &Effect) -> Option<QuitAnswer> {
        let answer = match effect {
            Effect::Exit => QuitAnswer::Go,
            Effect::ShowWindow { url } if asks_to_quit(url) => QuitAnswer::Stay,
            Effect::Menu(state) if state.start_server => QuitAnswer::AskAgain,
            _ => return None,
        };
        std::mem::take(&mut self.waits).then_some(answer)
    }
}
