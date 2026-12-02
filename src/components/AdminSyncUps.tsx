import React, { useEffect, useMemo, useState } from 'react';
import { addDays, format, startOfWeek } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import {
  DailySyncUp,
  SyncUpEmployeeSummary,
  SyncUpOverallGranularity,
  SyncUpOverallReport,
  UserProfile,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  deleteSyncUpOverallReport,
  saveSyncUpOverallReport,
} from '../lib/firestoreService';
import {
  formatDateLong,
  formatDateShort,
  getDayOfWeekName,
  getTodayInTimezone,
} from '../lib/dateUtils';
import {
  exportOverallSyncUpCsv,
  exportOverallSyncUpExcel,
  formatOverallSyncUpMarkdown,
} from '../lib/exportUtils';

interface AdminSyncUpsProps {
  employees: UserProfile[];
  dailySyncUps: DailySyncUp[];
  initialEmployeeUid?: string | null;
  onClearInitialEmployee?: () => void;
}

function getWeekBounds(anchorDateStr: string): { startDate: string; endDate: string; label: string } {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(anchorDateStr)
    ? anchorDateStr
    : new Date().toISOString().slice(0, 10);
  const parsed = new Date(`${safe}T00:00:00`);
  const monday = startOfWeek(parsed, { weekStartsOn: 1 });
  const sunday = addDays(monday, 6);
  const startDate = format(monday, 'yyyy-MM-dd');
  const endDate = format(sunday, 'yyyy-MM-dd');
  return {
    startDate,
    endDate,
    label: `Week of ${format(monday, 'dd MMM')} – ${format(sunday, 'dd MMM yyyy')}`,
  };
}

export const AdminSyncUps: React.FC<AdminSyncUpsProps> = ({
  employees,
  dailySyncUps,
  initialEmployeeUid = null,
  onClearInitialEmployee,
}) => {
  const { userProfile, settings } = useAuth();
  const today = getTodayInTimezone(settings.timezone);

  const [activeTab, setActiveTab] = useState<'employees' | 'reports'>('employees');

  // Employee -> Day-Wise Sync-Ups state
  const [selectedEmployeeUid, setSelectedEmployeeUid] = useState<string | null>(initialEmployeeUid);
  const [empSearch, setEmpSearch] = useState('');
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');

  // Overall AI Reports (Day-Wise & Week-Wise) state
  const [reports, setReports] = useState<SyncUpOverallReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [granularity, setGranularity] = useState<SyncUpOverallGranularity>('day');
  const [analysisMode, setAnalysisMode] = useState<'fast' | 'deep'>('fast');
  const [anchorDate, setAnchorDate] = useState(today);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState<string>('');
  const [reportError, setReportError] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  useEffect(() => {
    if (initialEmployeeUid) {
      setSelectedEmployeeUid(initialEmployeeUid);
      setActiveTab('employees');
    }
  }, [initialEmployeeUid]);

  useEffect(() => {
    setReportsLoading(true);
    const unsub = onSnapshot(
      collection(db, 'syncUpReports'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SyncUpOverallReport, 'id'>),
          }))
          .sort((a, b) => {
            if (a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
            return (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0);
          });
        setReports(list);
        setReportsLoading(false);
      },
      (err) => {
        setReportsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'syncUpReports');
      }
    );
    return () => unsub();
  }, []);

  // ============================================================================
  // TAB 1: LIST OF EMPLOYEES -> DAY-WISE SYNC-UPS
  // ============================================================================
  const employeeDirectoryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        uid: string;
        fullName: string;
        employeeId: string;
        email: string;
        department: string;
        accountStatus: UserProfile['accountStatus'];
        syncUpCount: number;
        latestDate: string;
        todaySubmitted: boolean;
      }
    >();

    employees.forEach((emp) => {
      map.set(emp.uid, {
        uid: emp.uid,
        fullName: emp.fullName,
        employeeId: emp.employeeId,
        email: emp.email,
        department: emp.department || '',
        accountStatus: emp.accountStatus,
        syncUpCount: 0,
        latestDate: '',
        todaySubmitted: false,
      });
    });

    dailySyncUps.forEach((entry) => {
      let row = map.get(entry.employeeUid);
      if (!row) {
        row = {
          uid: entry.employeeUid,
          fullName: entry.employeeName,
          employeeId: entry.employeeId,
          email: '',
          department: '',
          accountStatus: 'active',
          syncUpCount: 0,
          latestDate: '',
          todaySubmitted: false,
        };
        map.set(entry.employeeUid, row);
      }
      row.syncUpCount += 1;
      if (entry.date === today) row.todaySubmitted = true;
      if (!row.latestDate || entry.date > row.latestDate) {
        row.latestDate = entry.date;
      }
    });

    const q = empSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((row) => {
        if (!q) return true;
        return (
          row.fullName.toLowerCase().includes(q) ||
          row.employeeId.toLowerCase().includes(q) ||
          row.email.toLowerCase().includes(q) ||
          row.department.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (b.latestDate !== a.latestDate) return b.latestDate.localeCompare(a.latestDate);
        return a.fullName.localeCompare(b.fullName);
      });
  }, [employees, dailySyncUps, empSearch, today]);

  const selectedEmployee = useMemo(() => {
    if (!selectedEmployeeUid) return null;
    return employeeDirectoryRows.find((r) => r.uid === selectedEmployeeUid) ?? null;
  }, [employeeDirectoryRows, selectedEmployeeUid]);

  const selectedEmployeeSyncUps = useMemo(() => {
    if (!selectedEmployeeUid) return [];
    return dailySyncUps
      .filter((entry) => {
        if (entry.employeeUid !== selectedEmployeeUid) return false;
        if (startDateFilter && entry.date < startDateFilter) return false;
        if (endDateFilter && entry.date > endDateFilter) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [dailySyncUps, selectedEmployeeUid, startDateFilter, endDateFilter]);

  const handleBackToEmployees = () => {
    setSelectedEmployeeUid(null);
    setStartDateFilter('');
    setEndDateFilter('');
    onClearInitialEmployee?.();
  };

  // ============================================================================
  // TAB 2: OVERALL AI REPORTS (DAY-WISE & WEEK-WISE)
  // ============================================================================
  const targetWindow = useMemo(() => {
    if (granularity === 'day') {
      return {
        reportId: `day_${anchorDate}`,
        startDate: anchorDate,
        endDate: anchorDate,
        periodLabel: `${getDayOfWeekName(anchorDate)}, ${formatDateLong(anchorDate)}`,
      };
    }
    const wb = getWeekBounds(anchorDate);
    return {
      reportId: `week_${wb.startDate}`,
      startDate: wb.startDate,
      endDate: wb.endDate,
      periodLabel: wb.label,
    };
  }, [granularity, anchorDate]);

  const entriesInWindow = useMemo(() => {
    return dailySyncUps
      .filter(
        (entry) =>
          entry.date >= targetWindow.startDate && entry.date <= targetWindow.endDate
      )
      .sort((a, b) =>
        a.date !== b.date
          ? b.date.localeCompare(a.date)
          : a.employeeName.localeCompare(b.employeeName)
      );
  }, [dailySyncUps, targetWindow.startDate, targetWindow.endDate]);

  const participatingUidsInWindow = useMemo(
    () => new Set(entriesInWindow.map((e) => e.employeeUid)),
    [entriesInWindow]
  );

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );

  const activeReport = useMemo(
    () => reports.find((r) => r.id === targetWindow.reportId) ?? null,
    [reports, targetWindow.reportId]
  );

  const handleAnalyzePeriod = async () => {
    if (!userProfile) return;
    if (entriesInWindow.length === 0) {
      setReportError(`No employee daily sync-ups found for ${targetWindow.periodLabel}.`);
      return;
    }

    setAnalyzing(true);
    setAnalysisStatus(
      analysisMode === 'fast'
        ? `Analyzing ${entriesInWindow.length} sync-up(s) with Fast AI...`
        : `Running deep analysis on ${entriesInWindow.length} sync-up(s)...`
    );
    setReportError(null);
    try {
      const resp = await fetch('/api/syncups/analyze-overall?stream=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({
          granularity,
          analysisMode,
          stream: true,
          startDate: targetWindow.startDate,
          endDate: targetWindow.endDate,
          periodLabel: targetWindow.periodLabel,
          totalActiveEmployees: activeEmployees.length,
          entries: entriesInWindow.map((e) => ({
            employeeName: e.employeeName,
            employeeId: e.employeeId,
            date: e.date,
            tasksText: e.tasksText,
          })),
        }),
      });

      type ReportPayload = {
        executiveSummary: string;
        overallThemes: string[];
        perEmployeeSummaries: SyncUpEmployeeSummary[];
        blockers: string[];
        followUps: string[];
        employeeCount: number;
        entryCount: number;
        generatedAt: string;
      };

      let generatedReport: ReportPayload | undefined;
      const contentType = resp.headers.get('content-type') || '';

      if (contentType.includes('text/event-stream') && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processBlock = (block: string) => {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) return;
          const parsed = JSON.parse(dataLines.join('\n')) as {
            stage?: string;
            chars?: number;
            entryCount?: number;
            report?: ReportPayload;
            error?: string;
          };

          if (eventName === 'status') {
            if (parsed.stage === 'fallback') {
              setAnalysisStatus('Primary model busy, switching to backup model...');
            } else {
              setAnalysisStatus(
                `Analyzing ${parsed.entryCount ?? entriesInWindow.length} sync-up(s)...`
              );
            }
          } else if (eventName === 'progress') {
            setAnalysisStatus(
              `Generating report (${Math.max(1, Math.round((parsed.chars || 0) / 100) / 10)}k chars received)...`
            );
          } else if (eventName === 'complete' && parsed.report) {
            generatedReport = parsed.report;
          } else if (eventName === 'error') {
            throw new Error(parsed.error || 'Failed to generate overall sync-up analysis.');
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx !== -1) {
            const block = buffer.slice(0, sepIdx).trim();
            buffer = buffer.slice(sepIdx + 2);
            if (block) processBlock(block);
            sepIdx = buffer.indexOf('\n\n');
          }
        }
        if (buffer.trim()) {
          processBlock(buffer.trim());
        }
      } else {
        const data = (await resp.json().catch(() => ({}))) as {
          report?: ReportPayload;
          error?: string;
        };
        if (!resp.ok || !data.report) {
          throw new Error(data.error || 'Failed to generate overall sync-up analysis.');
        }
        generatedReport = data.report;
      }

      if (!generatedReport) {
        throw new Error('Failed to generate overall sync-up analysis.');
      }

      setAnalysisStatus('Saving report...');
      await saveSyncUpOverallReport({
        reportId: targetWindow.reportId,
        isExisting: Boolean(activeReport),
        report: {
          granularity,
          startDate: targetWindow.startDate,
          endDate: targetWindow.endDate,
          periodLabel: targetWindow.periodLabel,
          executiveSummary: generatedReport.executiveSummary,
          overallThemes: generatedReport.overallThemes,
          perEmployeeSummaries: generatedReport.perEmployeeSummaries,
          blockers: generatedReport.blockers,
          followUps: generatedReport.followUps,
          employeeCount: generatedReport.employeeCount,
          entryCount: generatedReport.entryCount,
          generatedByUid: userProfile.uid,
          generatedByName: userProfile.fullName,
          generatedAt: generatedReport.generatedAt,
        },
      });
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to analyze daily sync-ups right now.'
      );
    } finally {
      setAnalyzing(false);
      setAnalysisStatus('');
    }
  };

  const handleCopyMarkdown = async (rep: SyncUpOverallReport) => {
    const md = formatOverallSyncUpMarkdown(rep, entriesInWindow);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMarkdown(true);
      window.setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSelectSavedReport = (rep: SyncUpOverallReport) => {
    setGranularity(rep.granularity);
    setAnchorDate(rep.startDate);
    setReportError(null);
  };

  return (
    <div className="space-y-5">
      {/* Top Segmented Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('employees')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'employees'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Employee Sync-Ups (Day-Wise)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'reports'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Overall AI Reports (Day &amp; Week)
          </button>
        </div>

        <div className="text-xs font-mono text-slate-500 tabular-nums">
          {dailySyncUps.length} total sync-up{dailySyncUps.length === 1 ? '' : 's'} ·{' '}
          {reports.length} AI report{reports.length === 1 ? '' : 's'}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: EMPLOYEE LIST -> DAY-WISE SYNC-UPS                            */}
      {/* ==================================================================== */}
      {activeTab === 'employees' && !selectedEmployee && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Employee Daily Sync-Ups</h2>
              <p className="text-xs text-slate-500">
                Select an employee to inspect their daily voice/text sync-ups arranged by date.
              </p>
            </div>
            <div className="relative sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder="Search employee name, ID, or dept..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {employeeDirectoryRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No employees match your search.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Employee ID</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Today ({today})</th>
                      <th className="py-3 px-4 text-right">Sync-Ups Recorded</th>
                      <th className="py-3 px-4">Latest Sync-Up</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {employeeDirectoryRows.map((row) => (
                      <tr
                        key={row.uid}
                        onClick={() => setSelectedEmployeeUid(row.uid)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                              {row.fullName.charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <p className="font-medium text-slate-900">{row.fullName}</p>
                              {row.email && <p className="text-xs text-slate-500">{row.email}</p>}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {row.employeeId}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {row.department || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                          <span
                            className={
                              row.todaySubmitted
                                ? 'font-medium text-emerald-700'
                                : 'text-slate-400'
                            }
                          >
                            {row.todaySubmitted ? 'Recorded' : 'Not recorded'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {row.syncUpCount}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {row.latestDate ? formatDateShort(row.latestDate) : 'None yet'}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEmployeeUid(row.uid);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 min-h-[36px]"
                          >
                            <span>Day-Wise Sync-Ups</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'employees' && selectedEmployee && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={handleBackToEmployees}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 min-h-[40px] whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Employees</span>
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-slate-400 shrink-0" />
                    <h2 className="text-lg font-semibold text-slate-900 truncate">
                      {selectedEmployee.fullName}
                    </h2>
                  </div>
                  <p className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                    {selectedEmployee.employeeId}
                    {selectedEmployee.department ? ` · ${selectedEmployee.department}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="date"
                  value={startDateFilter}
                  onChange={(e) => setStartDateFilter(e.target.value)}
                  aria-label="From date"
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={endDateFilter}
                  onChange={(e) => setEndDateFilter(e.target.value)}
                  aria-label="To date"
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {selectedEmployeeSyncUps.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No daily sync-ups found for {selectedEmployee.fullName}.
            </div>
          ) : (
            <div className="space-y-4">
              {selectedEmployeeSyncUps.map((entry) => (
                <section
                  key={entry.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  {/* Date Mentioned First */}
                  <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <CalendarDays className="w-4 h-4 text-blue-700 shrink-0" />
                      <h3 className="text-sm font-semibold text-slate-900">
                        {getDayOfWeekName(entry.date)}, {formatDateLong(entry.date)}
                      </h3>
                      <span className="text-xs font-mono text-slate-500">{entry.date}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-500">
                      {entry.updatedAt
                        ? `Updated ${entry.updatedAt.toDate().toLocaleString()}`
                        : 'Saved'}
                    </span>
                  </div>

                  {/* Sync-Up Text of That Day */}
                  <div className="p-5">
                    <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                      {entry.tasksText}
                    </p>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: OVERALL AI REPORTS (DAY-WISE & WEEK-WISE)                     */}
      {/* ==================================================================== */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          {/* Controls Panel */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Overall Sync-Up AI Analysis
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Analyze daily sync-up updates across all employees to generate a Day-Wise or Week-Wise executive report.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setAnalysisMode('fast');
                      setReportError(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      analysisMode === 'fast'
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Fast Summary
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAnalysisMode('deep');
                      setReportError(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      analysisMode === 'deep'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Deep Analysis
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setGranularity('day');
                      setReportError(null);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      granularity === 'day'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Day-Wise Report
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGranularity('week');
                      setReportError(null);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      granularity === 'week'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Week-Wise Report
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end pt-1">
              <div className="lg:col-span-4 space-y-1.5">
                <label htmlFor="report-anchor-date" className="block text-xs font-medium text-slate-700">
                  {granularity === 'day' ? 'Select Date' : 'Select Any Date in Target Week (Mon–Sun)'}
                </label>
                <input
                  id="report-anchor-date"
                  type="date"
                  value={anchorDate}
                  max={today}
                  onChange={(e) => {
                    setAnchorDate(e.target.value);
                    setReportError(null);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg bg-white min-h-[42px]"
                />
              </div>

              <div className="lg:col-span-4 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
                <p className="text-xs font-medium text-slate-500">{targetWindow.periodLabel}</p>
                <p className="text-sm font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {participatingUidsInWindow.size}/{activeEmployees.length || participatingUidsInWindow.size} employees · {entriesInWindow.length} record{entriesInWindow.length === 1 ? '' : 's'}
                </p>
              </div>

              <div className="lg:col-span-4 flex justify-end">
                <button
                  type="button"
                  disabled={analyzing || entriesInWindow.length === 0}
                  onClick={() => void handleAnalyzePeriod()}
                  className="w-full lg:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 min-h-[42px] whitespace-nowrap"
                >
                  {analyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{analysisStatus || 'Analyzing Sync-Ups...'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {activeReport ? 'Regenerate AI Report' : 'Analyze & Generate Report'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {reportError && (
              <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {reportError}
              </div>
            )}
          </section>

          {/* Report Body OR Empty Prompt */}
          {activeReport ? (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="text-xs font-mono uppercase tracking-wide text-blue-700 font-semibold">
                    {activeReport.granularity === 'week'
                      ? 'Week-Wise Overall Report'
                      : 'Day-Wise Overall Report'}
                  </p>
                  <h3 className="text-xl font-bold text-slate-900 mt-1">
                    {activeReport.periodLabel}
                  </h3>
                  <p className="text-xs font-mono text-slate-500 mt-1 tabular-nums">
                    {activeReport.startDate} to {activeReport.endDate} · {activeReport.employeeCount}{' '}
                    employee{activeReport.employeeCount === 1 ? '' : 's'} · {activeReport.entryCount}{' '}
                    record{activeReport.entryCount === 1 ? '' : 's'} · Generated by{' '}
                    {activeReport.generatedByName}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportOverallSyncUpExcel(activeReport, entriesInWindow)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 min-h-[38px]"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Export Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportOverallSyncUpCsv(activeReport, entriesInWindow)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 min-h-[38px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyMarkdown(activeReport)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 min-h-[38px]"
                  >
                    {copiedMarkdown ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Markdown</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSyncUpOverallReport(activeReport.id)}
                    className="p-2 text-red-600 border border-slate-200 rounded-lg hover:bg-red-50 min-h-[38px]"
                    title="Delete saved report"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Executive Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">Executive Summary</h4>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {activeReport.executiveSummary}
                </p>
              </div>

              {/* Overall Themes */}
              {activeReport.overallThemes.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-sm font-semibold text-slate-900">Organization Focus Themes</h4>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeReport.overallThemes.map((theme, idx) => (
                      <li
                        key={idx}
                        className="px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-800"
                      >
                        {theme}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Per-Employee Digests */}
              {activeReport.perEmployeeSummaries.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Per-Employee Digest ({activeReport.perEmployeeSummaries.length})
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {activeReport.perEmployeeSummaries.map((emp, idx) => (
                      <div
                        key={`${emp.employeeId}-${idx}`}
                        className="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-white"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">
                              {emp.employeeName}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {emp.employeeId ? `${emp.employeeId} · ` : ''}
                              {emp.daysSubmitted} day{emp.daysSubmitted === 1 ? '' : 's'} submitted
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold ${
                              emp.statusTone === 'Blocked'
                                ? 'text-red-700'
                                : emp.statusTone === 'Needs Attention'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {emp.statusTone}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 leading-relaxed">{emp.summary}</p>
                        {emp.keyHighlights.length > 0 && (
                          <ul className="space-y-1 pt-1 border-t border-slate-100">
                            {emp.keyHighlights.map((h, hIdx) => (
                              <li key={hIdx} className="text-xs text-slate-600 flex gap-2">
                                <span className="text-blue-700 font-bold">·</span>
                                <span>{h}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Blockers & Follow-ups */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-amber-200 bg-amber-50/40 rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-semibold text-amber-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    Blockers &amp; Risks ({activeReport.blockers.length})
                  </h4>
                  {activeReport.blockers.length === 0 ? (
                    <p className="text-xs text-slate-600">No blockers reported for this period.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-amber-950 list-disc pl-4">
                      {activeReport.blockers.map((b, idx) => (
                        <li key={idx}>{b}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="border border-slate-200 bg-slate-50 rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Recommended Follow-Ups ({activeReport.followUps.length})
                  </h4>
                  {activeReport.followUps.length === 0 ? (
                    <p className="text-xs text-slate-600">No follow-ups identified.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                      {activeReport.followUps.map((f, idx) => (
                        <li key={idx}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-800">
                No {granularity === 'week' ? 'week-wise' : 'day-wise'} AI report generated yet for{' '}
                {targetWindow.periodLabel}.
              </p>
              <p className="text-xs text-slate-500">
                {entriesInWindow.length > 0
                  ? `Found ${entriesInWindow.length} sync-up record${entriesInWindow.length === 1 ? '' : 's'} across ${participatingUidsInWindow.size} employee${participatingUidsInWindow.size === 1 ? '' : 's'}. Click "Analyze & Generate Report" above.`
                  : 'No employees have submitted a daily sync-up for this period yet.'}
              </p>
            </div>
          )}

          {/* Saved Reports History Switcher */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Saved AI Sync-Up Reports</h3>
                <p className="text-xs text-slate-500">
                  Click any generated Day-Wise or Week-Wise report to reopen it.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {reports.length} saved
              </span>
            </div>

            {reportsLoading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading saved reports...</div>
            ) : reports.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No AI sync-up reports generated yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {reports.map((rep) => {
                  const selected = rep.id === activeReport?.id;
                  return (
                    <div
                      key={rep.id}
                      onClick={() => handleSelectSavedReport(rep)}
                      className={`px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-colors ${
                        selected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {rep.granularity === 'week' ? 'Week-Wise' : 'Day-Wise'} · {rep.periodLabel}
                        </p>
                        <p className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
                          {rep.startDate} to {rep.endDate} · {rep.employeeCount} employees ·{' '}
                          {rep.entryCount} records
                        </p>
                      </div>
                      <span className="text-xs font-medium text-blue-700">
                        {selected ? 'Viewing' : 'Open Report'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
