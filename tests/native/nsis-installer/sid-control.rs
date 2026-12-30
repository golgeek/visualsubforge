// SPDX-License-Identifier: GPL-3.0-or-later
#[cfg(test)]
#[test]
fn sid_ownership_survives_another_token_query() {
    // SAFETY: both owners stay alive through the comparisons and their
    // pointers must refer to their respective live token allocations.
    unsafe {
        let pid = GetCurrentProcessId();
        let first = get_sid(pid).expect("current token");
        let second = get_sid(pid).expect("second token");
        for owner in [&first, &second] {
            assert!(owner
                ._token_info
                .as_ptr_range()
                .contains(&owner.sid.cast_const().cast()));
        }
        assert!(EqualSid(first.sid, second.sid) != FALSE);
        assert!(belongs_to_user(&first, pid));
        assert!(!belongs_to_user(&first, 0));
    }
}
