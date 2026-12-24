//! macOS ends an app that is told to quit, from its menu, its Dock icon, or a log-out, unless its delegate answers otherwise.
//! Tauri's delegate does not answer, so this adds the answer: later, once the shell has decided. AppKit then holds the log-out, and
//! runs the main run loop in its modal panel mode, one of the common modes, in which Tauri's event loop and `performSelector` still work.

use crate::glue::Input;
use objc2::ffi::{class_addMethod, object_getClass};
use objc2::runtime::{AnyObject, Bool, Imp, Sel};
use objc2::{class, msg_send, sel};
use prism_desktop_core::Event;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicPtr, Ordering};
use std::sync::mpsc::Sender;
use std::sync::OnceLock;

/// `NSTerminateNow`
const NOW: usize = 1;
/// `NSTerminateLater`
const LATER: usize = 2;

type ShouldTerminate = extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize;
type Answer = extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);

static SENDER: OnceLock<Sender<Input>> = OnceLock::new();
/// The app's delegate, which lives as long as the app.
static DELEGATE: AtomicPtr<AnyObject> = AtomicPtr::new(null_mut());

extern "C-unwind" fn should_terminate(_: *mut AnyObject, _: Sel, _: *mut AnyObject) -> usize {
    // The glue is gone only while the app exits.
    let heard = SENDER.get().is_some_and(|sender| sender.send(Input::Event(Event::PlatformQuit)).is_ok());
    if heard { LATER } else { NOW }
}

/// Any object says that the app quits, and none that it stays.
extern "C-unwind" fn answer(_: *mut AnyObject, _: Sel, quits: *mut AnyObject) {
    // SAFETY: `performSelectorOnMainThread` calls this on the main thread, and the message has the signature that AppKit declares.
    unsafe {
        let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let () = msg_send![application, replyToApplicationShouldTerminate: Bool::new(!quits.is_null())];
    }
}

/// Sends each request to terminate the app to the shell as `PlatformQuit`. Runs on the main thread, once the app has its delegate.
pub fn hand_over_termination(sender: Sender<Input>) {
    if SENDER.set(sender).is_err() {
        return;
    }
    // SAFETY: the main thread asks AppKit for the live application and its delegate. The added methods have the signatures that they are
    // registered with: an object argument, and an `NSUInteger` result for `applicationShouldTerminate:` or none for the answer.
    unsafe {
        let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![application, delegate];
        if delegate.is_null() {
            return;
        }
        let class = object_getClass(delegate).cast_mut();
        class_addMethod(class, sel!(prismAnswerTermination:), std::mem::transmute::<Answer, Imp>(answer), c"v@:@".as_ptr());
        DELEGATE.store(delegate, Ordering::Release);
        class_addMethod(class, sel!(applicationShouldTerminate:), std::mem::transmute::<ShouldTerminate, Imp>(should_terminate), c"Q@:@".as_ptr());
    }
}

/// Removes the app's notifications from Notification Center. Only the process that showed one hears that it was chosen, so one that
/// outlives its process would do nothing.
pub fn clear_notifications() {
    // SAFETY: the plugin that shows the notifications uses the same center, which any thread may message. It is null outside a bundle.
    unsafe {
        let center: *mut AnyObject = msg_send![class!(NSUserNotificationCenter), defaultUserNotificationCenter];
        if !center.is_null() {
            let () = msg_send![center, removeAllDeliveredNotifications];
        }
    }
}

/// Answers the request that waits. The main thread does it outside Tauri's event handler, which AppKit calls again while it ends the app.
pub fn answer_termination(quits: bool) {
    let delegate = DELEGATE.load(Ordering::Acquire);
    if delegate.is_null() {
        return;
    }
    let argument = if quits { delegate } else { null_mut() };
    // SAFETY: any thread may send this message, the delegate is alive, and it has the method since `hand_over_termination`.
    unsafe {
        let () = msg_send![delegate, performSelectorOnMainThread: sel!(prismAnswerTermination:), withObject: argument, waitUntilDone: false];
    }
}
