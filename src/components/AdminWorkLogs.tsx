import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  Eye,
  History,
  Search,
  Users,
  X,
} from 'lucide-react';
import { AuditLog, TASK_STATUSES, TaskStatus, UserProfile, WorkLog } from '../types';
import { useAuth } from '../contexts/AuthContext';
import {
  formatDateLong,
  formatDateShort,
  formatDuration,
  formatTime12h,
  getDayOfWeekName,
} from '../lib/dateUtils';
import { fetchAuditLogsForWorkLog } from '../lib/firestoreService';

interface AdminWorkLogsProps {
  employees: UserProfile[];
  workLogs: WorkLog[];
  initialEmployeeUid?: string | null;
  onClearInitialEmployee?: () => void;
}

export const AdminWorkLogs: React.FC<AdminWorkLogsProps> = ({
  employees,
  workLogs,
  initialEmployeeUid = null,
  onClearInitialEmployee,
}) => {
  const { categories } = useAuth();

  const [selectedEmployeeUid, setSelectedEmployeeUid] = useState<string | null>(initialEmployeeUid);
  const [empSearch, setEmpSearch] = useState('');
  const [statusAccountFilter, setStatusAccountFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Day-wise filters for selected employee
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatus | 'ALL'>('ALL');
  const [textFilter, setTextFilter] = useState('');

  // Audit inspect modal
  const [selectedLog, setSelectedLog] = useState<WorkLog | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  useEffect(() => {
    if (initialEmployeeUid) {
      setSelectedEmployeeUid(initialEmployeeUid);
    }
  }, [initialEmployeeUid]);

  const submittedLogs = useMemo(
    () => workLogs.filter((l) => l.entryStatus === 'Submitted'),
    [workLogs]
  );

  // Build employee list (from directory + fallback for any logs whose user isn't in directory)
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
        role: UserProfile['role'];
        logsCount: number;
        completedCount: number;
        plannedMinutes: number;
        actualMinutes: number;
        daysLoggedCount: number;
        latestDate: string;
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
        role: emp.role,
        logsCount: 0,
        completedCount: 0,
        plannedMinutes: 0,
        actualMinutes: 0,
        daysLoggedCount: 0,
        latestDate: '',
      });
    });

    const daySets = new Map<string, Set<string>>();
    submittedLogs.forEach((log) => {
      let row = map.get(log.employeeUid);
      if (!row) {
        row = {
          uid: log.employeeUid,
          fullName: log.employeeName,
          employeeId: log.employeeId,
          email: '',
          department: '',
          accountStatus: 'active',
          role: 'employee',
          logsCount: 0,
          completedCount: 0,
          plannedMinutes: 0,
          actualMinutes: 0,
          daysLoggedCount: 0,
          latestDate: '',
        };
        map.set(log.employeeUid, row);
      }
      row.logsCount += 1;
      if (log.status === 'Completed') row.completedCount += 1;
      row.plannedMinutes += log.plannedMinutes || 0;
      row.actualMinutes += log.actualMinutes || 0;
      if (!row.latestDate || log.date > row.latestDate) {
        row.latestDate = log.date;
      }
      let set = daySets.get(log.employeeUid);
      if (!set) {
        set = new Set<string>();
        daySets.set(log.employeeUid, set);
      }
      set.add(log.date);
    });

    map.forEach((row, uid) => {
      row.daysLoggedCount = daySets.get(uid)?.size ?? 0;
    });

    const q = empSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((row) => {
        if (statusAccountFilter !== 'all' && row.accountStatus !== statusAccountFilter) {
          return false;
        }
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
  }, [employees, submittedLogs, empSearch, statusAccountFilter]);

  const selectedEmployee = useMemo(() => {
    if (!selectedEmployeeUid) return null;
    return employeeDirectoryRows.find((r) => r.uid === selectedEmployeeUid) ?? null;
  }, [employeeDirectoryRows, selectedEmployeeUid]);

  const selectedEmployeeLogs = useMemo(() => {
    if (!selectedEmployeeUid) return [];
    const q = textFilter.trim().toLowerCase();
    return submittedLogs.filter((log) => {
      if (log.employeeUid !== selectedEmployeeUid) return false;
      if (startDate && log.date < startDate) return false;
      if (endDate && log.date > endDate) return false;
      if (categoryFilter !== 'ALL' && log.categoryName !== categoryFilter) return false;
      if (taskStatusFilter !== 'ALL' && log.status !== taskStatusFilter) return false;
      if (
        q &&
        !log.tasks.toLowerCase().includes(q) &&
        !log.outcome.toLowerCase().includes(q) &&
        !log.customOutcome.toLowerCase().includes(q) &&
        !log.categoryName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    submittedLogs,
    selectedEmployeeUid,
    startDate,
    endDate,
    categoryFilter,
    taskStatusFilter,
    textFilter,
  ]);

  // Day-wise grouping (Date FIRST, then logs for that date)
  const dayWiseGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        date: string;
        logs: WorkLog[];
        plannedMinutes: number;
        actualMinutes: number;
        completedCount: number;
      }
    >();

    selectedEmployeeLogs.forEach((log) => {
      let g = groups.get(log.date);
      if (!g) {
        g = {
          date: log.date,
          logs: [],
          plannedMinutes: 0,
          actualMinutes: 0,
          completedCount: 0,
        };
        groups.set(log.date, g);
      }
      g.logs.push(log);
      g.plannedMinutes += log.plannedMinutes || 0;
      g.actualMinutes += log.actualMinutes || 0;
      if (log.status === 'Completed') g.completedCount += 1;
    });

    return Array.from(groups.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [selectedEmployeeLogs]);

  const uniqueCategories = useMemo(() => {
    const names = new Set<string>();
    categories.forEach((c) => {
      if (c.name) names.add(c.name);
    });
    submittedLogs.forEach((l) => {
      if (l.categoryName) names.add(l.categoryName);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [categories, submittedLogs]);

  const openDetailModal = async (log: WorkLog) => {
    setSelectedLog(log);
    setAuditLogs([]);
    setAuditLoading(true);
    try {
      const logs = await fetchAuditLogsForWorkLog(log.id);
      setAuditLogs(logs);
    } catch {
      setAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleBackToEmployees = () => {
    setSelectedEmployeeUid(null);
    setStartDate('');
    setEndDate('');
    setCategoryFilter('ALL');
    setTaskStatusFilter('ALL');
    setTextFilter('');
    onClearInitialEmployee?.();
  };

  // ============================================================================
  // STEP 1: LIST OF EMPLOYEES
  // ============================================================================
  if (!selectedEmployee) {
    return (
      <div className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Employee Work Logs</h2>
              <p className="text-xs text-slate-500">
                Select an employee to inspect their day-wise work logs organized by date.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {employeeDirectoryRows.length} employee{employeeDirectoryRows.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder="Search employee name, ID, email, or department..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <select
              value={statusAccountFilter}
              onChange={(e) => setStatusAccountFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="all">All Account Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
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
                    <th className="py-3 px-4 text-right">Days Logged</th>
                    <th className="py-3 px-4 text-right">Work Logs</th>
                    <th className="py-3 px-4 text-right">Actual Hours</th>
                    <th className="py-3 px-4">Latest Work Log</th>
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
                            {row.email && (
                              <p className="text-xs text-slate-500">{row.email}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {row.employeeId}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {row.department || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {row.daysLoggedCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                        {row.logsCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                        {formatDuration(row.actualMinutes)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {row.latestDate ? formatDateShort(row.latestDate) : 'No logs yet'}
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
                          <span>Day-Wise Logs</span>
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
    );
  }

  // ============================================================================
  // STEP 2: SELECTED EMPLOYEE -> DAY-WISE WORK LOGS (DATE FIRST, THEN LOGS)
  // ============================================================================
  return (
    <div className="space-y-5">
      {/* Back Header + Employee Summary */}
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
                {selectedEmployee.email ? ` · ${selectedEmployee.email}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
            <div className="text-right">
              <span className="block text-slate-500 font-sans">Days Shown</span>
              <span className="text-sm font-semibold text-slate-900">{dayWiseGroups.length}</span>
            </div>
            <div className="text-right">
              <span className="block text-slate-500 font-sans">Entries</span>
              <span className="text-sm font-semibold text-slate-900">{selectedEmployeeLogs.length}</span>
            </div>
            <div className="text-right">
              <span className="block text-slate-500 font-sans">Actual Hours</span>
              <span className="text-sm font-semibold text-slate-900">
                {formatDuration(
                  selectedEmployeeLogs.reduce((acc, l) => acc + (l.actualMinutes || 0), 0)
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={textFilter}
              onChange={(e) => setTextFilter(e.target.value)}
              placeholder="Search task or outcome..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="From date"
            className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="To date"
            className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Categories</option>
            {uniqueCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={taskStatusFilter}
            onChange={(e) => setTaskStatusFilter(e.target.value as TaskStatus | 'ALL')}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Task Statuses</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Day-Wise Grouped Work Logs (Date First -> Work Logs of That Day) */}
      {dayWiseGroups.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No submitted work logs found for {selectedEmployee.fullName} matching your filters.
        </div>
      ) : (
        <div className="space-y-4">
          {dayWiseGroups.map((dayGroup) => (
            <section
              key={dayGroup.date}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              {/* Date Mentioned First */}
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CalendarDays className="w-4 h-4 text-blue-700 shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {getDayOfWeekName(dayGroup.date)}, {formatDateLong(dayGroup.date)}
                  </h3>
                  <span className="text-xs font-mono text-slate-500">{dayGroup.date}</span>
                </div>
                <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600">
                  <span>
                    {dayGroup.logs.length} entr{dayGroup.logs.length === 1 ? 'y' : 'ies'}
                  </span>
                  <span>Planned {formatDuration(dayGroup.plannedMinutes)}</span>
                  <span className="font-semibold text-slate-900">
                    Actual {formatDuration(dayGroup.actualMinutes)}
                  </span>
                </div>
              </div>

              {/* Work Logs of That Day */}
              <div className="divide-y divide-slate-200">
                {dayGroup.logs.map((log) => (
                  <div
                    key={log.id}
                    className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50/50 transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900">{log.categoryName}</span>
                        <span className="text-slate-300">·</span>
                        <span
                          className={`font-medium ${
                            log.status === 'Completed'
                              ? 'text-emerald-700'
                              : log.status === 'Blocked'
                                ? 'text-red-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {log.status}
                        </span>
                        {log.startTime && log.endTime && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-500">
                              {formatTime12h(log.startTime)}–{formatTime12h(log.endTime)}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-sm font-medium text-slate-900 whitespace-pre-wrap">
                        {log.tasks}
                      </p>
                      <p className="text-xs text-slate-600">
                        Outcome: {log.customOutcome || log.outcome || '-'}
                      </p>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <div className="text-right font-mono tabular-nums text-xs">
                        <span className="text-slate-500">
                          Planned {formatDuration(log.plannedMinutes)} /{' '}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {formatDuration(log.actualMinutes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openDetailModal(log)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 min-h-[34px]"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Read-Only Detail & Audit History Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Work Log Details · {selectedLog.employeeName}
                </h3>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {selectedLog.employeeId} · {selectedLog.date} · {selectedLog.categoryName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-sm">
                <p className="font-medium text-slate-900 whitespace-pre-wrap">{selectedLog.tasks}</p>
                <p className="text-xs text-slate-600">
                  Outcome: {selectedLog.customOutcome || selectedLog.outcome || '-'}
                </p>
                <p className="text-xs font-mono text-slate-600 tabular-nums">
                  Task Status: {selectedLog.status} · Planned {formatDuration(selectedLog.plannedMinutes)} · Actual {formatDuration(selectedLog.actualMinutes)} ({formatTime12h(selectedLog.startTime) || '-'} to {formatTime12h(selectedLog.endTime) || '-'})
                </p>
              </div>

              <div className="border-t border-slate-200 pt-4">
                <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
                  <History className="w-4 h-4 text-slate-500" />
                  Edit Audit History
                </h4>
                {auditLoading ? (
                  <p className="text-xs text-slate-500">Loading audit history...</p>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No edits recorded after submission.</p>
                ) : (
                  <div className="space-y-2.5">
                    {auditLogs.map((a) => (
                      <div key={a.id} className="p-3 rounded-lg border border-slate-200 text-xs">
                        <div className="flex items-center justify-between text-slate-600 mb-1">
                          <span className="font-semibold text-slate-900">
                            {a.changedByName} · {a.action.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono">
                            {a.timestamp ? a.timestamp.toDate().toLocaleString() : 'Pending'}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          Previous: {String(a.previousData?.tasks || '-')}
                        </p>
                        <p className="text-slate-800 mt-0.5">
                          Updated: {String(a.updatedData?.tasks || '-')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
