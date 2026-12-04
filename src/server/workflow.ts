// The income-certificate process as a pure state machine. Every transition the API allows lives here.

export type Role = 'operator' | 'lekhpal' | 'ri' | 'tehsildar';
export type Step =
  | 'doc_check' | 'field_verification' | 'review' | 'decision'
  | 'approved' | 'rejected' | 'returned_to_applicant';
export type Action =
  | 'forward' | 'return_to_applicant' | 'submit_report' | 'recommend' | 'send_back' | 'approve' | 'reject';

export const STEP_ROLE: Partial<Record<Step, Role>> = {
  doc_check: 'operator',
  field_verification: 'lekhpal',
  review: 'ri',
  decision: 'tehsildar',
};

const TRANSITIONS: Partial<Record<Step, Partial<Record<Action, Step>>>> = {
  doc_check: { forward: 'field_verification', return_to_applicant: 'returned_to_applicant' },
  field_verification: { submit_report: 'review' },
  review: { recommend: 'decision', send_back: 'field_verification' },
  decision: { approve: 'approved', reject: 'rejected', send_back: 'field_verification' },
};

// Actions that change a citizen's outcome negatively must carry a written reason.
export const NOTE_REQUIRED: Action[] = ['return_to_applicant', 'send_back', 'reject'];

export const SLA_DAYS = Number(process.env.SLA_DAYS ?? 15); // UP Janhit Guarantee Adhiniyam timeline for income certificate

export function transition(step: Step, action: Action, role: Role, note?: string): Step {
  if (STEP_ROLE[step] !== role) throw new WorkflowError(`Role ${role} cannot act on step ${step}`);
  const next = TRANSITIONS[step]?.[action];
  if (!next) throw new WorkflowError(`Action ${action} not allowed at step ${step}`);
  if (NOTE_REQUIRED.includes(action) && !note?.trim()) throw new WorkflowError(`A note is required for ${action}`);
  return next;
}

export function isOpen(step: Step) {
  return step in STEP_ROLE;
}

export class WorkflowError extends Error {}
