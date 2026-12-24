//! macOS ends an app that is told to quit, from its menu, its Dock icon, or a logout, unless its delegate answers otherwise.
//! Tauri's delegate does not answer, so this adds the answer: not now, and the shell decides.

use crate::glue::Input;
use objc2::ffi::{class_addMethod, object_getClass};
use objc2::runtime::{AnyObject, Imp, Sel};
use objc2::{class, msg_send, sel};
use prism_desktop_core::Event;
use std::sync::mpsc::Sender;
use std::sync::OnceLock;

/// `NSTerminateCancel`
const CANCEL: usize = 0;

type ShouldTerminate = extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize;

static SENDER: OnceLock<Sender<Input>> = OnceLock::new();

extern "C-unwind" fn should_terminate(_: *mut AnyObject, _: Sel, _: *mut AnyObject) -> usize {
    if let Some(sender) = SENDER.get() {
        let _ = sender.send(Input::Event(Event::PlatformQuit));
    }
    CANCEL
}

/// Sends each request to terminate the app to the shell as `PlatformQuit`. Runs on the main thread, once the app has its delegate.
pub fn hand_over_termination(sender: Sender<Input>) {
    if SENDER.set(sender).is_err() {
        return;
    }
    // SAFETY: the main thread asks AppKit for the live application and its delegate, and the added method has the signature that
    // `applicationShouldTerminate:` declares, an object argument and an `NSUInteger` result.
    unsafe {
        let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![application, delegate];
        if delegate.is_null() {
            return;
        }
        let answer = std::mem::transmute::<ShouldTerminate, Imp>(should_terminate);
        class_addMethod(object_getClass(delegate).cast_mut(), sel!(applicationShouldTerminate:), answer, c"Q@:@".as_ptr());
    }
}
