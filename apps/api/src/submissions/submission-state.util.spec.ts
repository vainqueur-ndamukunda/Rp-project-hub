import { describe, expect, it } from 'vitest';
import {
  chapterSubmissionBlockReason,
  finalBookBlockReason,
  isProjectLockedAfterApproval,
} from './submission-state.util';

const policy = { allowReplaceWhilePending: false };

describe('submission state rules', () => {
  it('allows chapters in NOT_STARTED or IN_PROGRESS only', () => {
    expect(chapterSubmissionBlockReason('NOT_STARTED', policy, false)).toBeNull();
    expect(chapterSubmissionBlockReason('IN_PROGRESS', policy, false)).toBeNull();
    expect(chapterSubmissionBlockReason('PENDING', policy, false)).toContain('PENDING');
    expect(chapterSubmissionBlockReason('IN_REVIEW', policy, false)).toContain('review');
    expect(chapterSubmissionBlockReason('DONE', policy, false)).toContain('approved');
  });

  it('supports configurable replacement while PENDING', () => {
    expect(
      chapterSubmissionBlockReason('PENDING', { allowReplaceWhilePending: true }, false),
    ).toBeNull();
  });

  it('blocks all chapters once the project is locked', () => {
    for (const status of ['NOT_STARTED', 'IN_PROGRESS', 'PENDING', 'IN_REVIEW', 'DONE']) {
      expect(chapterSubmissionBlockReason(status, policy, true)).toContain('locked');
    }
  });

  it('locks after final approval, publication approval or publication progress', () => {
    const base = {
      finalSupervisorApprovedAt: null,
      publicationApprovedAt: null,
      publicationStatus: null,
      overallStatus: 'PENDING_APPROVAL',
    };
    expect(isProjectLockedAfterApproval(base)).toBe(false);
    expect(isProjectLockedAfterApproval({ ...base, finalSupervisorApprovedAt: new Date() })).toBe(true);
    expect(isProjectLockedAfterApproval({ ...base, publicationApprovedAt: new Date() })).toBe(true);
    expect(isProjectLockedAfterApproval({ ...base, publicationStatus: 'PENDING' })).toBe(true);
    expect(isProjectLockedAfterApproval({ ...base, publicationStatus: 'PUBLISHED' })).toBe(true);
    expect(isProjectLockedAfterApproval({ ...base, overallStatus: 'APPROVED' })).toBe(true);
    expect(isProjectLockedAfterApproval({ ...base, overallStatus: 'PUBLISHED' })).toBe(true);
  });

  it('gates the final book on required chapters, approvals and publication rows', () => {
    expect(finalBookBlockReason({ requiredChaptersNotDone: 2, projectLocked: false, hasPublicationRow: false })).toContain('2 remaining');
    expect(finalBookBlockReason({ requiredChaptersNotDone: 0, projectLocked: true, hasPublicationRow: false })).toContain('cannot be submitted or replaced');
    expect(finalBookBlockReason({ requiredChaptersNotDone: 0, projectLocked: false, hasPublicationRow: true })).not.toBeNull();
    expect(finalBookBlockReason({ requiredChaptersNotDone: 0, projectLocked: false, hasPublicationRow: false })).toBeNull();
  });
});
