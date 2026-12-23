//! Quick add's window on a Mac. A panel takes the keyboard while the app in use stays in front. An ordinary window
//! brings all of Daysworth forward with it, and the main window then gets what the user types.
use objc2::{MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained};
use objc2_app_kit::{NSBackingStoreType, NSColor, NSPanel, NSScreen, NSStatusWindowLevel, NSView, NSWindowCollectionBehavior, NSWindowStyleMask};
use objc2_foundation::{NSPoint, NSRect, NSSize, ns_string};
use std::cell::OnceCell;

define_class!(
    // SAFETY: NSPanel may be subclassed, and Panel has no Drop.
    #[unsafe(super(NSPanel))]
    #[thread_kind = MainThreadOnly]
    #[name = "DaysworthPanel"]
    struct Panel;

    impl Panel {
        // Without this, a window with no title bar refuses the keyboard.
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool {
            true
        }
    }
);

thread_local! {
    // Only ever touched on the main thread, where windows live.
    static PANEL: OnceCell<Retained<Panel>> = const { OnceCell::new() };
}

fn with(f: impl FnOnce(&Panel)) {
    PANEL.with(|panel| {
        if let Some(panel) = panel.get() {
            f(panel);
        }
    });
}

/// Moves a web view out of its own window, which stays hidden, and into the panel.
///
/// # Safety
/// "view" must point to a live view.
pub unsafe fn set_up(view: *mut std::ffi::c_void, width: f64, height: f64) {
    let Some(main) = MainThreadMarker::new() else { return };
    let frame = NSRect::new(NSPoint::ZERO, NSSize::new(width, height));
    let this = Panel::alloc(main).set_ivars(());
    let panel: Retained<Panel> = unsafe {
        msg_send![super(this), initWithContentRect: frame, styleMask: NSWindowStyleMask::NonactivatingPanel, backing: NSBackingStoreType::Buffered, defer: false]
    };
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setTitle(ns_string!("Quick add"));
    panel.setHidesOnDeactivate(false);
    panel.setLevel(NSStatusWindowLevel);
    panel.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary);
    // The page draws its own rounded box and shadow.
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(false);
    let view = unsafe { &*view.cast::<NSView>() };
    panel.setContentView(Some(view));
    panel.makeFirstResponder(Some(view));
    PANEL.with(|cell| { let _ = cell.set(panel); });
}

/// Opens it on the screen in use, above the middle, so there is room for an answer below.
pub fn show() {
    with(|panel| {
        if let Some(screen) = NSScreen::mainScreen(panel.mtm()) {
            let (room, own) = (screen.visibleFrame(), panel.frame().size);
            panel.setFrameTopLeftPoint(NSPoint::new(room.origin.x + (room.size.width - own.width) / 2.0, room.origin.y + room.size.height * 0.78));
        }
        panel.makeKeyAndOrderFront(None);
    });
}

pub fn hide() {
    with(|panel| panel.orderOut(None));
}

/// Grows downwards: the top stays where it is.
pub fn set_height(height: f64) {
    with(|panel| {
        let now = panel.frame();
        let origin = NSPoint::new(now.origin.x, now.origin.y + now.size.height - height);
        panel.setFrame_display(NSRect::new(origin, NSSize::new(now.size.width, height)), true);
    });
}
