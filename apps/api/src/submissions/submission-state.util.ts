import type { SubmissionPolicy } from '../settings/submission-policy';

export interface ProjectApprovalState {
  finalSupervisorApprovedAt: Date | null;
  publicationApprovedAt: Date | null;
  publicationStatus: string | null;
  overallStatus: string;
}

/** True once the final book has been approved or publication has started; the project becomes read-only. */
export function isProjectLockedAfterApproval(state: ProjectApprovalState): boolean {
  return (
    state.finalSupervisorApprovedAt !== null ||
    state.publicationApprovedAt !== null ||
    state.overallStatus === 'APPROVED' ||
    state.overallStatus === 'PUBLISHED' ||
    (state.publicationStatus !== null &&
      ['PENDING', 'APPROVED', 'PUBLISHED'].includes(state.publicationStatus))
  );
}

/** Returns null when the chapter may accept a new or replacement submission, otherwise a safe reason. */
export function chapterSubmissionBlockReason(
  chapterStatus: string,
  policy: Pick<SubmissionPolicy, 'allowReplaceWhilePending'>,
  projectLocked: boolean,
): string | null {
  if (projectLocked) {
    return 'Project is locked after final approval or publication.';
  }
  switch (chapterStatus) {
    case 'NOT_STARTED':
    case 'IN_PROGRESS':
      return null;
    case 'PENDING':
      return policy.allowReplaceWhilePending
        ? null
        : 'This chapter is pending supervisor review; replacement while PENDING is disabled by institutional policy.';
    case 'IN_REVIEW':
      return 'This chapter is currently under supervisor review and cannot be replaced.';
    case 'DONE':
      return 'This chapter has been approved and cannot be replaced.';
    default:
      return 'Chapter status does not allow submissions.';
  }
}

/** Returns null when the final book may be submitted/replaced, otherwise a safe reason. */
export function finalBookBlockReason(input: {
  requiredChaptersNotDone: number;
  projectLocked: boolean;
  hasPublicationRow: boolean;
}): string | null {
  if (input.projectLocked || input.hasPublicationRow) {
    return 'The final book cannot be submitted or replaced after final approval or publication has started.';
  }
  if (input.requiredChaptersNotDone > 0) {
    return `All required chapters must be DONE before submitting the final book (${input.requiredChaptersNotDone} remaining).`;
  }
  return null;
}
