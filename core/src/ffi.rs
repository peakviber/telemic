//! C ABI for calling `telemic-core` from Swift (macOS), C/C++, or C# (Windows).
//!
//! Configuration and snapshots cross the boundary as UTF-8 JSON strings so the
//! ABI stays small and forward-compatible. Strings returned by `telemic_*` must
//! be freed with `telemic_string_free`.

use crate::audio::LoopbackDriverSink;
use crate::receiver::{PcmSinkFn, Receiver, ReceiverConfig};
use crate::sender::{Sender, SenderConfig};
use std::ffi::{c_char, c_void, CStr, CString};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::runtime::Runtime;

fn runtime() -> &'static Runtime {
    static RT: OnceLock<Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .thread_name("telemic-core")
            .build()
            .expect("tokio runtime")
    })
}

pub type TelemicPcmCallback =
    Option<extern "C" fn(samples: *const f32, count: usize, ctx: *mut c_void)>;

pub struct TelemicReceiver {
    inner: Receiver,
}

pub struct TelemicSender {
    inner: Sender,
}

fn cstr_to_str<'a>(p: *const c_char) -> Option<&'a str> {
    if p.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(p).to_str().ok() }
}

fn into_c_string(s: String) -> *mut c_char {
    CString::new(s).map(|c| c.into_raw()).unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "C" fn telemic_string_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe {
            let _ = CString::from_raw(ptr);
        }
    }
}

/// Starts a receiver from JSON `ReceiverConfig`.
///
/// If `use_macos_driver` is non-zero, decoded PCM is sent to `127.0.0.1:47811`.
/// If `pcm_cb` is non-null, decoded PCM is also passed to `pcm_cb(samples, count, ctx)`.
#[no_mangle]
pub extern "C" fn telemic_receiver_start(
    config_json: *const c_char,
    use_macos_driver: bool,
    pcm_cb: TelemicPcmCallback,
    ctx: *mut c_void,
) -> *mut TelemicReceiver {
    let cfg: ReceiverConfig = match cstr_to_str(config_json) {
        Some(s) if !s.is_empty() => match serde_json::from_str(s) {
            Ok(c) => c,
            Err(_) => return std::ptr::null_mut(),
        },
        _ => ReceiverConfig::default(),
    };

    let driver = if use_macos_driver {
        LoopbackDriverSink::connect().ok().map(|d| Mutex::new(d))
    } else {
        None
    };
    let ctx_addr = ctx as usize;
    let sink: PcmSinkFn = Arc::new(move |pcm: &[f32]| {
        if let Some(d) = &driver {
            d.lock().unwrap().write_pcm(pcm);
        }
        if let Some(cb) = pcm_cb {
            cb(pcm.as_ptr(), pcm.len(), ctx_addr as *mut c_void);
        }
    });

    match runtime().block_on(Receiver::start(cfg, sink)) {
        Ok(inner) => Box::into_raw(Box::new(TelemicReceiver { inner })),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_snapshot_json(r: *const TelemicReceiver) -> *mut c_char {
    let Some(r) = (unsafe { r.as_ref() }) else {
        return std::ptr::null_mut();
    };
    match serde_json::to_string(&r.inner.snapshot()) {
        Ok(s) => into_c_string(s),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_decide(
    r: *const TelemicReceiver,
    peer_id: *const c_char,
    approve: bool,
) {
    if let (Some(r), Some(id)) = (unsafe { r.as_ref() }, cstr_to_str(peer_id)) {
        r.inner.decide(id, approve);
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_select(r: *const TelemicReceiver, peer_id: *const c_char) {
    if let Some(r) = unsafe { r.as_ref() } {
        r.inner.select(cstr_to_str(peer_id));
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_set_muted(
    r: *const TelemicReceiver,
    peer_id: *const c_char,
    muted: bool,
) {
    if let (Some(r), Some(id)) = (unsafe { r.as_ref() }, cstr_to_str(peer_id)) {
        r.inner.set_muted(id, muted);
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_set_gain(
    r: *const TelemicReceiver,
    peer_id: *const c_char,
    gain: f32,
) {
    if let (Some(r), Some(id)) = (unsafe { r.as_ref() }, cstr_to_str(peer_id)) {
        r.inner.set_gain(id, gain);
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_forget(r: *const TelemicReceiver, peer_id: *const c_char) {
    if let (Some(r), Some(id)) = (unsafe { r.as_ref() }, cstr_to_str(peer_id)) {
        r.inner.forget(id);
    }
}

#[no_mangle]
pub extern "C" fn telemic_receiver_stop_and_free(r: *mut TelemicReceiver) {
    if !r.is_null() {
        unsafe {
            let boxed = Box::from_raw(r);
            runtime().block_on(boxed.inner.stop_and_wait());
        }
    }
}

/// Connects a sender from JSON `SenderConfig`. Returns NULL on connection failure.
#[no_mangle]
pub extern "C" fn telemic_sender_connect(config_json: *const c_char) -> *mut TelemicSender {
    let Some(s) = cstr_to_str(config_json) else {
        return std::ptr::null_mut();
    };
    let Ok(cfg) = serde_json::from_str::<SenderConfig>(s) else {
        return std::ptr::null_mut();
    };
    match runtime().block_on(Sender::connect(cfg)) {
        Ok(inner) => Box::into_raw(Box::new(TelemicSender { inner })),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn telemic_sender_push_pcm(
    s: *const TelemicSender,
    samples: *const f32,
    count: usize,
) {
    if let Some(s) = unsafe { s.as_ref() } {
        if !samples.is_null() && count > 0 {
            let slice = unsafe { std::slice::from_raw_parts(samples, count) };
            s.inner.push_pcm(slice);
        }
    }
}

#[no_mangle]
pub extern "C" fn telemic_sender_status_json(s: *const TelemicSender) -> *mut c_char {
    let Some(s) = (unsafe { s.as_ref() }) else {
        return std::ptr::null_mut();
    };
    match serde_json::to_string(&s.inner.status()) {
        Ok(s) => into_c_string(s),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn telemic_sender_disconnect_and_free(s: *mut TelemicSender) {
    if !s.is_null() {
        unsafe {
            let boxed = Box::from_raw(s);
            boxed.inner.disconnect();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn receiver_ffi_lifecycle_and_snapshot() {
        let cfg = CString::new(r#"{"port":0,"receiver_name":"FFI Mac","page_url":"https://send.telemic.app/"}"#).unwrap();
        let r = telemic_receiver_start(cfg.as_ptr(), false, None, std::ptr::null_mut());
        assert!(!r.is_null());
        let snap_ptr = telemic_receiver_snapshot_json(r);
        assert!(!snap_ptr.is_null());
        let snap = unsafe { CStr::from_ptr(snap_ptr).to_str().unwrap().to_string() };
        telemic_string_free(snap_ptr);
        assert!(snap.contains("127.0.0.1"));
        assert!(snap.contains("pairing_token"));
        assert!(snap.contains("approved_tokens"));
        telemic_receiver_stop_and_free(r);
    }
}
