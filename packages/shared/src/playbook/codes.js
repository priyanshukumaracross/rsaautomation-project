// Playbook reference codes (no data file): safe to import in the browser apps (CRM, partner app).
// CRM blueprint, pp. 217–223.
export const CONFIDENCE = ['Confirmed', 'Probable', 'Symptoms identified – fault unknown', 'Technical assessment required'];
export const DISPATCH = {
  D0: 'No dispatch', D1: 'Hold for technical desk', D2: 'RSA technician (T1)', D3: 'RSA mechanic (T2)', D4: 'EV technician (T3)',
  D5: 'Key / locksmith (T4)', D6: 'Tow (method by rule)', D7: 'Special tow', D8: 'Recovery (winch / crane)', D9: 'Emergency hold',
};
export const TECH_LEVEL = { T0: 'Agent / bot (remote)', T1: 'RSA technician', T2: 'RSA mechanic', T3: 'EV technician', T4: 'Key / locksmith' };
/** Resolution codes captured at closure; ftc = counts as first-time correct. */
export const RESOLUTION_CODES = [
  { code: 'R01', label: 'Resolved by phone guidance', ftc: 'Yes' },
  { code: 'R02', label: 'Resolved on site as diagnosed', ftc: 'Yes' },
  { code: 'R03', label: 'Resolved on site, but a different fault than diagnosed', ftc: 'Service yes, diagnosis no' },
  { code: 'R04', label: 'On-site attempt converted to tow', ftc: "No (unless outcome was 'Symptoms identified' with tow as alternative)" },
  { code: 'R05', label: 'Tow completed as diagnosed', ftc: 'Yes' },
  { code: 'R06', label: 'Tow dispatched, but fixed on site (tow not needed)', ftc: 'No' },
  { code: 'R07', label: 'Wrong equipment sent – re-dispatch', ftc: 'No' },
  { code: 'R08', label: 'Cancelled by customer', ftc: 'Excluded' },
  { code: 'R09', label: 'Customer not reachable / not at vehicle', ftc: 'Excluded' },
  { code: 'R10', label: 'Not covered – paid service accepted', ftc: 'Per R01–R07' },
  { code: 'R11', label: 'Not covered – declined', ftc: 'Excluded' },
  { code: 'R12', label: 'Handed to emergency services', ftc: 'Excluded' },
];
export const ROOT_CAUSES = [
  { code: 'RC-01', label: 'Customer misunderstood the question' },
  { code: 'RC-02', label: 'Customer gave a wrong answer (e.g. could not see the display)' },
  { code: 'RC-03', label: 'A differentiating question was missing' },
  { code: 'RC-04', label: 'Outcome mapped to the wrong service' },
  { code: 'RC-05', label: 'Vehicle master data wrong (fuel, transmission, drivetrain)' },
  { code: 'RC-06', label: 'Agent skipped or reworded a mandatory question' },
  { code: 'RC-07', label: 'Intermittent fault, not present on arrival' },
  { code: 'RC-08', label: 'Technician misdiagnosis' },
  { code: 'RC-09', label: 'Fault beyond remote diagnosis (needed equipment)' },
];
/** Fixed cancel reasons (p. 12 / NB-02). */
export const CANCEL_REASONS = [
  { id: 'started', label: 'Vehicle started / fixed itself', outcome: 'O-CANCEL-FIXED' },
  { id: 'own_help', label: 'Arranged my own help', outcome: 'O-CANCEL-OWN' },
  { id: 'waiting', label: 'Waiting too long', outcome: 'O-STATUS', note: 'Offer escalation once before cancelling' },
  { id: 'charges', label: 'Charges not acceptable', outcome: 'O-CANCEL-CHG' },
  { id: 'duplicate', label: 'Duplicate request', outcome: 'O-CANCEL-OTHER' },
  { id: 'other', label: 'Other reason', outcome: 'O-CANCEL-OTHER' },
];
/** Emotion fields saved on every turn (pp. 24–25). */
export const EMOTIONS = ['angry', 'frustrated', 'annoyed', 'scared', 'anxious', 'exhausted', 'distressed', 'confused', 'embarrassed', 'sceptical', 'calm', 'rushed', 'grateful', 'abusive', 'possibly unwell'];
export const EMOTION_TRENDS = ['improving', 'stable', 'worsening'];

