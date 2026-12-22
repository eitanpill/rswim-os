import { attendanceNightly, attendanceProcessAbsence } from './attendance';
import {
  billingApplyGrowWebhook,
  billingCancelMandate,
  billingClosureCredits,
  billingCollectRun,
  billingCreateLink,
  billingDailyDunning,
  billingPortalRequest,
  billingPortalRequestSweep,
  billingIssueReceipts,
  billingProviderRefund,
  billingTrialOffset,
} from './billing';
import {
  commsAiTriage,
  commsParentBot,
  commsAutomations,
  commsDispatch,
  commsHolidayNotice,
  brainInbound,
  crmPipelineSync,
} from './comms';
import {
  brainEveningSummary,
  brainLearning,
  brainMemory,
  brainMonthlyReport,
  brainMorningCheck,
  brainWeeklyCoach,
} from './brain';
import { corePing } from './core-ping';
import { crmApplyWebhook, crmImportContacts, crmPushGuardian, crmSmartImport } from './crm';
import { importsWhatsappScan, importsWhatsappScanAuto } from './whatsapp-scan';
import { outboxRelay } from './outbox-relay';
import {
  schedulingApplyShiftChange,
  schedulingApplySubstitute,
  schedulingEscalateShiftChanges,
  schedulingSubstituteWaves,
} from './scheduling';
import { institutionsPrintInvoice, institutionsPrintReceipt } from './institutions';
import { reportsDailyInsights, reportsWeeklyDigest } from './reports';
import {
  platformBillSchool,
  platformCheckDomain,
  platformDaily,
  platformMonthlyBilling,
  platformSchoolCreated,
  platformSupportExpiry,
} from './platform';
import { diveDailyReminders } from './dive';
import { formsSeal } from './seal-forms';
import {
  commsGhlBridgeCheck,
  commsGhlBridgePull,
  commsGhlTemplateLinks,
  crmGhlSync,
} from './ghl-bridge';
import { lodgingGuestReminders, lodgingMorningBrief } from './lodging';
import { brainLeadFollowUps, enrollmentTrialReminders } from './leads';
import { platformProvisionDatabase, platformSyncSchool } from './tenancy';
import { transportPlanRuns } from './transport';
import {
  commsWhatsAppCheck,
  commsWhatsAppOnboard,
  commsWhatsAppRegister,
  commsWhatsAppTemplates,
  commsWhatsAppTemplateSync,
} from './whatsapp';

export const functions = [
  outboxRelay,
  commsGhlBridgeCheck,
  commsGhlBridgePull,
  commsGhlTemplateLinks,
  crmGhlSync,
  commsWhatsAppCheck,
  commsWhatsAppOnboard,
  commsWhatsAppRegister,
  commsWhatsAppTemplates,
  commsWhatsAppTemplateSync,
  lodgingMorningBrief,
  lodgingGuestReminders,
  brainLeadFollowUps,
  enrollmentTrialReminders,
  transportPlanRuns,
  reportsWeeklyDigest,
  reportsDailyInsights,
  platformSchoolCreated,
  platformProvisionDatabase,
  platformSyncSchool,
  platformCheckDomain,
  platformBillSchool,
  platformMonthlyBilling,
  platformDaily,
  platformSupportExpiry,
  institutionsPrintInvoice,
  institutionsPrintReceipt,
  corePing,
  crmPushGuardian,
  crmImportContacts,
  crmSmartImport,
  importsWhatsappScan,
  importsWhatsappScanAuto,
  crmApplyWebhook,
  schedulingApplyShiftChange,
  schedulingEscalateShiftChanges,
  schedulingApplySubstitute,
  schedulingSubstituteWaves,
  attendanceProcessAbsence,
  attendanceNightly,
  formsSeal,
  billingCollectRun,
  billingCreateLink,
  billingApplyGrowWebhook,
  billingIssueReceipts,
  billingProviderRefund,
  billingCancelMandate,
  billingTrialOffset,
  billingClosureCredits,
  billingDailyDunning,
  billingPortalRequest,
  billingPortalRequestSweep,
  diveDailyReminders,
  ...commsAutomations,
  commsDispatch,
  commsHolidayNotice,
  commsAiTriage,
  commsParentBot,
  brainInbound,
  brainMorningCheck,
  brainEveningSummary,
  brainMemory,
  brainLearning,
  brainWeeklyCoach,
  brainMonthlyReport,
  crmPipelineSync,
];
