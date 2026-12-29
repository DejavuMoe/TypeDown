//! Native OS credential store bridge for TypeDown Custom HTTP upload secrets
//! (Win32 Credential Manager on Windows, Security.framework Keychain on macOS)
//! plus owner-only `0600` atomic vault file writes.

use std::{
    fs,
    io::Write as _,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use nsh_core::prelude::*;

#[native_module("typedown-secrets")]
fn native(registry: &mut Registry) {
    registry.module::<Keyring>();
}

/// Native OS credential storage and restricted vault file writer.
#[module]
pub struct Keyring;

#[module]
impl Keyring {
    /// Identifier of the native OS credential backend on this target.
    pub fn backend() -> String {
        imp::BACKEND.to_owned()
    }

    /// Reads a secret from the OS credential store; returns `None` if absent.
    pub fn get(service: String, account: String) -> Result<Option<String>, String> {
        validate_id(&service, "service")?;
        validate_id(&account, "account")?;
        imp::get(&service, &account)
    }

    /// Creates or atomically overwrites a secret in the OS credential store.
    pub fn set(service: String, account: String, secret: String) -> Result<(), String> {
        validate_id(&service, "service")?;
        validate_id(&account, "account")?;
        if secret.is_empty() {
            return Err("secret cannot be empty".to_owned());
        }
        imp::set(&service, &account, &secret)
    }

    /// Deletes a secret from the OS credential store (`false` if already absent).
    pub fn remove(service: String, account: String) -> Result<bool, String> {
        validate_id(&service, "service")?;
        validate_id(&account, "account")?;
        imp::remove(&service, &account)
    }

    /// Atomically writes hex-encoded encrypted vault bytes to `path` with `0600` permissions on Unix.
    pub fn seal(path: String, hex: String) -> Result<(), String> {
        if path.is_empty() || path.contains('\0') {
            return Err("invalid vault path".to_owned());
        }
        let bytes = decode_hex(&hex)?;
        write_atomic_restricted(Path::new(&path), &bytes)
    }
}

fn validate_id(value: &str, kind: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > 256 || value.contains('\0') {
        return Err(format!("invalid {kind}"));
    }
    Ok(())
}

fn decode_hex(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() % 2 != 0 {
        return Err("odd hex length".to_owned());
    }
    let mut out = Vec::with_capacity(hex.len() / 2);
    let raw = hex.as_bytes();
    let nibble = |b: u8| -> Result<u8, String> {
        match b {
            b'0'..=b'9' => Ok(b - b'0'),
            b'a'..=b'f' => Ok(b - b'a' + 10),
            b'A'..=b'F' => Ok(b - b'A' + 10),
            _ => Err("invalid hex digit".to_owned()),
        }
    };
    let mut i = 0;
    while i < raw.len() {
        let hi = nibble(raw[i])?;
        let lo = nibble(raw[i + 1])?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Ok(out)
}

fn write_atomic_restricted(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "vault path has no parent directory".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|e| format!("mkdir failed: {e}"))?;
        if parent.file_name().and_then(|n| n.to_str()) == Some(".vault") {
            fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
                .map_err(|e| format!("chmod parent 0700 failed: {e}"))?;
        }
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let tmp = parent.join(format!(".secrets-{}-{nonce}.tmp", std::process::id()));
        let write_res = (|| -> Result<(), String> {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp)
                .map_err(|e| format!("open temp vault failed: {e}"))?;
            file.set_permissions(fs::Permissions::from_mode(0o600))
                .map_err(|e| format!("chmod 0600 failed: {e}"))?;
            file.write_all(bytes)
                .map_err(|e| format!("write temp vault failed: {e}"))?;
            file.sync_all()
                .map_err(|e| format!("sync temp vault failed: {e}"))?;
            drop(file);
            fs::rename(&tmp, target).map_err(|e| format!("rename vault failed: {e}"))?;
            fs::set_permissions(target, fs::Permissions::from_mode(0o600))
                .map_err(|e| format!("chmod target 0600 failed: {e}"))?;
            Ok(())
        })();
        if write_res.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        write_res
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let tmp = parent.join(format!(".secrets-{}-{nonce}.tmp", std::process::id()));
        let write_res = (|| -> Result<(), String> {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&tmp)
                .map_err(|e| format!("open temp vault failed: {e}"))?;
            file.write_all(bytes)
                .map_err(|e| format!("write temp vault failed: {e}"))?;
            file.sync_all()
                .map_err(|e| format!("sync temp vault failed: {e}"))?;
            drop(file);
            fs::rename(&tmp, target).map_err(|e| format!("rename vault failed: {e}"))?;
            Ok(())
        })();
        if write_res.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        write_res
    }
}

#[cfg(windows)]
mod imp {
    use core::ffi::c_void;

    pub const BACKEND: &str = "credential-manager";
    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const CRED_MAX_BLOB_BYTES: usize = 2560;
    const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    struct CredentialW {
        flags: u32,
        cred_type: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written_low: u32,
        last_written_high: u32,
        credential_blob_size: u32,
        credential_blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
        fn CredReadW(
            target_name: *const u16,
            cred_type: u32,
            flags: u32,
            credential: *mut *mut CredentialW,
        ) -> i32;
        fn CredDeleteW(target_name: *const u16, cred_type: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut c_void);
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }

    struct CredGuard(*mut CredentialW);
    impl Drop for CredGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CredFree(self.0.cast()) };
            }
        }
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(core::iter::once(0)).collect()
    }

    fn target_name(service: &str, account: &str) -> Vec<u16> {
        wide(&format!("{service}/{account}"))
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
        let target = target_name(service, account);
        let mut ptr: *mut CredentialW = core::ptr::null_mut();
        let ok = unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err == ERROR_NOT_FOUND {
                return Ok(None);
            }
            return Err(format!("CredReadW failed ({err})"));
        }
        let guard = CredGuard(ptr);
        let cred = unsafe { &*guard.0 };
        let size = cred.credential_blob_size as usize;
        let bytes = if size == 0 || cred.credential_blob.is_null() {
            &[]
        } else {
            unsafe { core::slice::from_raw_parts(cred.credential_blob, size) }
        };
        core::str::from_utf8(bytes)
            .map(|s| Some(s.to_owned()))
            .map_err(|_| "stored credential is not valid UTF-8".to_owned())
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), String> {
        let blob = secret.as_bytes();
        if blob.len() > CRED_MAX_BLOB_BYTES {
            return Err("secret exceeds Win32 Credential Manager blob limit".to_owned());
        }
        let mut target = target_name(service, account);
        let mut user = wide(account);
        let cred = CredentialW {
            flags: 0,
            cred_type: CRED_TYPE_GENERIC,
            target_name: target.as_mut_ptr(),
            comment: core::ptr::null_mut(),
            last_written_low: 0,
            last_written_high: 0,
            credential_blob_size: blob.len() as u32,
            credential_blob: blob.as_ptr() as *mut u8,
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: core::ptr::null_mut(),
            target_alias: core::ptr::null_mut(),
            user_name: user.as_mut_ptr(),
        };
        let ok = unsafe { CredWriteW(&cred, 0) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            return Err(format!("CredWriteW failed ({err})"));
        }
        Ok(())
    }

    pub fn remove(service: &str, account: &str) -> Result<bool, String> {
        let target = target_name(service, account);
        let ok = unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok != 0 {
            return Ok(true);
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_NOT_FOUND {
            return Ok(false);
        }
        Err(format!("CredDeleteW failed ({err})"))
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use core::ffi::c_void;

    pub const BACKEND: &str = "keychain";
    const UTF8_ENCODING: u32 = 0x0800_0100;
    const ERR_SEC_SUCCESS: i32 = 0;
    const ERR_SEC_PARAM: i32 = -50;
    const ERR_SEC_NOT_AVAILABLE: i32 = -25291;
    const ERR_SEC_AUTH_FAILED: i32 = -25293;
    const ERR_SEC_DUPLICATE_ITEM: i32 = -25299;
    const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
    const ERR_SEC_INTERACTION_NOT_ALLOWED: i32 = -25308;
    const K_SEC_UNLOCK_STATE_STATUS: u32 = 1;
    const K_SEC_WRITE_PERM_STATUS: u32 = 4;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFRelease(cf: *const c_void);
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: u8,
        ) -> *const c_void;
        fn CFDataCreate(alloc: *const c_void, bytes: *const u8, length: isize) -> *const c_void;
        fn CFDataGetBytePtr(the_data: *const c_void) -> *const u8;
        fn CFDataGetLength(the_data: *const c_void) -> isize;
        fn CFDictionaryCreate(
            allocator: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            num_values: isize,
            key_call_backs: *const c_void,
            value_call_backs: *const c_void,
        ) -> *const c_void;
    }

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecClass: *const c_void;
        static kSecClassGenericPassword: *const c_void;
        static kSecAttrService: *const c_void;
        static kSecAttrAccount: *const c_void;
        static kSecValueData: *const c_void;
        static kSecReturnData: *const c_void;
        static kSecMatchLimit: *const c_void;
        static kSecMatchLimitOne: *const c_void;
        static kSecUseAuthenticationUI: *const c_void;
        static kSecUseAuthenticationUIFail: *const c_void;

        fn SecKeychainCopyDefault(keychain: *mut *const c_void) -> i32;
        fn SecKeychainGetStatus(keychain: *const c_void, keychain_status: *mut u32) -> i32;
        fn SecItemAdd(attributes: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemCopyMatching(query: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemUpdate(query: *const c_void, attributes_to_update: *const c_void) -> i32;
        fn SecItemDelete(query: *const c_void) -> i32;
    }

    struct CfRef(*const c_void);
    impl Drop for CfRef {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn cf_string(text: &str) -> Result<CfRef, String> {
        let ptr = unsafe {
            CFStringCreateWithBytes(
                core::ptr::null(),
                text.as_ptr(),
                text.len() as isize,
                UTF8_ENCODING,
                0,
            )
        };
        if ptr.is_null() {
            return Err("CFStringCreateWithBytes failed".to_owned());
        }
        Ok(CfRef(ptr))
    }

    fn cf_data(bytes: &[u8]) -> Result<CfRef, String> {
        let ptr = unsafe { CFDataCreate(core::ptr::null(), bytes.as_ptr(), bytes.len() as isize) };
        if ptr.is_null() {
            return Err("CFDataCreate failed".to_owned());
        }
        Ok(CfRef(ptr))
    }

    fn cf_dict(pairs: &[(*const c_void, *const c_void)]) -> Result<CfRef, String> {
        let keys: Vec<*const c_void> = pairs.iter().map(|(k, _)| *k).collect();
        let vals: Vec<*const c_void> = pairs.iter().map(|(_, v)| *v).collect();
        let ptr = unsafe {
            CFDictionaryCreate(
                core::ptr::null(),
                keys.as_ptr(),
                vals.as_ptr(),
                pairs.len() as isize,
                &raw const kCFTypeDictionaryKeyCallBacks,
                &raw const kCFTypeDictionaryValueCallBacks,
            )
        };
        if ptr.is_null() {
            return Err("CFDictionaryCreate failed".to_owned());
        }
        Ok(CfRef(ptr))
    }

    // Checks that the default login Keychain exists and is unlocked before invoking `SecItem*` so headless
    // CI runners and locked sessions fail fast without GUI unlock prompts and fall back to `.vault/secrets.enc`.
    fn ensure_default_keychain_ready(writable: bool) -> Result<(), String> {
        let mut kc: *const c_void = core::ptr::null();
        let copy_status = unsafe { SecKeychainCopyDefault(&mut kc) };
        let kc_ref = CfRef(kc);
        if copy_status != ERR_SEC_SUCCESS || kc_ref.0.is_null() {
            return Err(format!(
                "SecKeychainCopyDefault unavailable ({ERR_SEC_NOT_AVAILABLE}: {copy_status})"
            ));
        }
        let mut status_bits: u32 = 0;
        let st = unsafe { SecKeychainGetStatus(kc_ref.0, &mut status_bits) };
        if st != ERR_SEC_SUCCESS {
            return Err(format!(
                "SecKeychainGetStatus unavailable ({ERR_SEC_NOT_AVAILABLE}: {st})"
            ));
        }
        if (status_bits & K_SEC_UNLOCK_STATE_STATUS) == 0 {
            return Err(format!(
                "SecKeychain is locked ({ERR_SEC_INTERACTION_NOT_ALLOWED})"
            ));
        }
        if writable && (status_bits & K_SEC_WRITE_PERM_STATUS) == 0 {
            return Err(format!(
                "SecKeychain is not writable ({ERR_SEC_AUTH_FAILED})"
            ));
        }
        Ok(())
    }

    // `SecItemAdd` on the file-based macOS Keychain rejects `kSecUseAuthenticationUI` with `errSecParam (-50)`,
    // so item attributes stay separate from read/update/delete query options.
    fn item_pairs(service: &CfRef, account: &CfRef) -> Vec<(*const c_void, *const c_void)> {
        unsafe {
            vec![
                (kSecClass, kSecClassGenericPassword),
                (kSecAttrService, service.0),
                (kSecAttrAccount, account.0),
            ]
        }
    }

    fn query_pairs(
        service: &CfRef,
        account: &CfRef,
        no_ui: bool,
    ) -> Vec<(*const c_void, *const c_void)> {
        let mut pairs = item_pairs(service, account);
        if no_ui {
            unsafe { pairs.push((kSecUseAuthenticationUI, kSecUseAuthenticationUIFail)) };
        }
        pairs
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
        ensure_default_keychain_ready(false)?;
        let service_cf = cf_string(service)?;
        let account_cf = cf_string(account)?;
        let run_copy = |no_ui: bool| -> Result<(i32, CfRef), String> {
            let mut pairs = query_pairs(&service_cf, &account_cf, no_ui);
            unsafe {
                pairs.push((kSecReturnData, kCFBooleanTrue));
                pairs.push((kSecMatchLimit, kSecMatchLimitOne));
            }
            let query = cf_dict(&pairs)?;
            let mut out: *const c_void = core::ptr::null();
            let st = unsafe { SecItemCopyMatching(query.0, &mut out) };
            Ok((st, CfRef(out)))
        };
        let (mut status, mut out_ref) = run_copy(true)?;
        if status == ERR_SEC_PARAM {
            (status, out_ref) = run_copy(false)?;
        }
        if status == ERR_SEC_ITEM_NOT_FOUND {
            return Ok(None);
        }
        if status != ERR_SEC_SUCCESS || out_ref.0.is_null() {
            return Err(format!("SecItemCopyMatching failed ({status})"));
        }
        let len = unsafe { CFDataGetLength(out_ref.0) };
        let ptr = unsafe { CFDataGetBytePtr(out_ref.0) };
        let bytes = if len <= 0 || ptr.is_null() {
            &[]
        } else {
            unsafe { core::slice::from_raw_parts(ptr, len as usize) }
        };
        core::str::from_utf8(bytes)
            .map(|s| Some(s.to_owned()))
            .map_err(|_| "stored keychain item is not valid UTF-8".to_owned())
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), String> {
        ensure_default_keychain_ready(true)?;
        let service_cf = cf_string(service)?;
        let account_cf = cf_string(account)?;
        let data_cf = cf_data(secret.as_bytes())?;
        let update = cf_dict(&unsafe { [(kSecValueData, data_cf.0)] })?;
        let run_update = |no_ui: bool| -> Result<i32, String> {
            let query = cf_dict(&query_pairs(&service_cf, &account_cf, no_ui))?;
            Ok(unsafe { SecItemUpdate(query.0, update.0) })
        };
        let mut status = run_update(true)?;
        if status == ERR_SEC_PARAM {
            status = run_update(false)?;
        }
        if status == ERR_SEC_SUCCESS {
            return Ok(());
        }
        if status == ERR_SEC_ITEM_NOT_FOUND {
            let mut add_pairs = item_pairs(&service_cf, &account_cf);
            unsafe { add_pairs.push((kSecValueData, data_cf.0)) };
            let add_dict = cf_dict(&add_pairs)?;
            let add_status = unsafe { SecItemAdd(add_dict.0, core::ptr::null_mut()) };
            if add_status == ERR_SEC_SUCCESS {
                return Ok(());
            }
            if add_status == ERR_SEC_DUPLICATE_ITEM {
                let mut retry = run_update(true)?;
                if retry == ERR_SEC_PARAM {
                    retry = run_update(false)?;
                }
                if retry == ERR_SEC_SUCCESS {
                    return Ok(());
                }
            }
            return Err(format!("SecItemAdd failed ({add_status})"));
        }
        Err(format!("SecItemUpdate failed ({status})"))
    }

    pub fn remove(service: &str, account: &str) -> Result<bool, String> {
        ensure_default_keychain_ready(true)?;
        let service_cf = cf_string(service)?;
        let account_cf = cf_string(account)?;
        let run_delete = |no_ui: bool| -> Result<i32, String> {
            let query = cf_dict(&query_pairs(&service_cf, &account_cf, no_ui))?;
            Ok(unsafe { SecItemDelete(query.0) })
        };
        let mut status = run_delete(true)?;
        if status == ERR_SEC_PARAM {
            status = run_delete(false)?;
        }
        if status == ERR_SEC_SUCCESS {
            return Ok(true);
        }
        if status == ERR_SEC_ITEM_NOT_FOUND {
            return Ok(false);
        }
        Err(format!("SecItemDelete failed ({status})"))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub const BACKEND: &str = "unavailable";

    pub fn get(_service: &str, _account: &str) -> Result<Option<String>, String> {
        Err("native OS keyring is unavailable on this target".to_owned())
    }

    pub fn set(_service: &str, _account: &str, _secret: &str) -> Result<(), String> {
        Err("native OS keyring is unavailable on this target".to_owned())
    }

    pub fn remove(_service: &str, _account: &str) -> Result<bool, String> {
        Err("native OS keyring is unavailable on this target".to_owned())
    }
}
