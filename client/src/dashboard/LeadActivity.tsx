import { Component, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import "./leadActivity.css";

/**
 * "Lead Activity & Performance" — the section under the Home dashboard.
 * The CRM engine works out the numbers (from each lead's timeline and its notes) and calls
 * mountLeadActivity() after every render; this file only draws them.
 */

export interface StatusSlice { status: string; count: number; color: string }
export interface LeadActivityProps {
  user: string;
  users: string[];          // more than one only for Managers and Admins
  days: number;             // 0 = all time, 1 = today, -1 = custom range
  fromDate?: string;
  toDate?: string;
  allLeadsCount: number;    // total visible leads in the CRM (or owned by the Sales Rep)
  todayLeadsCount: number;  // leads created today across all visible leads
  assignedCount: number;    // leads assigned to the user in the period
  totalLeads: number;       // unique leads the user attended in the period
  totalTouches: number;     // lead-days (a lead counted once per date)
  activeDays: number;       // days with activity in the period
  statuses: StatusSlice[];
  chart: { label: string; count: number }[]; // oldest first
  onUser: (u: string) => void;
  onDays: (d: number) => void;
  onFromDate?: (v: string) => void;
  onToDate?: (v: string) => void;
}

const RANGES: [number, string][] = [[1, "Today"], [7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [0, "All time"], [-1, "Custom range"]];
const pct = (n: number, t: number) => (t ? Math.round((n / t) * 1000) / 10 : 0);

function StatusTip({ active, payload, total }: { active?: boolean; payload?: { payload: StatusSlice }[]; total: number }) {
  if (!active || !payload?.length) return null;
  const s = payload[0].payload;
  return <div className="laTip"><b>{s.status}</b><span>{s.count} lead{s.count === 1 ? "" : "s"} · {pct(s.count, total)}%</span></div>;
}
function DayTip({ active, payload }: { active?: boolean; payload?: { payload: { label: string; count: number } }[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return <div className="laTip"><b>{d.label}</b><span>{d.count} lead{d.count === 1 ? "" : "s"} contacted</span></div>;
}

function LeadActivity(p: LeadActivityProps) {
  const pieData = p.statuses.length ? p.statuses : [{ status: "No contacted leads", count: 1, color: "#e6e9f0" }];
  const isAll = p.user === "__all";
  return (
    <>
      <div className="cardH laHead">
        <h3>Lead Activity &amp; Performance</h3>
        <span className="sp"></span>
        <span className="pill laTotal">Total leads <b>{p.allLeadsCount}</b></span>
        {p.users.length > 1 ? (
          <select className="viewSel" aria-label="Sales person" value={p.user} onChange={e => p.onUser(e.target.value)}>
            {p.users.map(u => <option key={u} value={u}>{u === "__all" ? "All" : u}</option>)}
          </select>
        ) : <span className="muted laWho">{p.user}</span>}
        <select className="viewSel" aria-label="Period" value={p.days} onChange={e => p.onDays(Number(e.target.value))}>
          {RANGES.map(([d, l]) => <option key={d} value={d}>{l}</option>)}
        </select>
        {p.days === -1 && (
          <div className="laCustom">
            <label><span>From</span><input type="date" aria-label="From date" value={p.fromDate || ""} max={p.toDate || undefined} onChange={e => p.onFromDate?.(e.target.value)} /></label>
            <label><span>To</span><input type="date" aria-label="To date" value={p.toDate || ""} min={p.fromDate || undefined} onChange={e => p.onToDate?.(e.target.value)} /></label>
          </div>
        )}
      </div>
      <div className="cardB">
        <div className={`laKpis${isAll ? " laKpis5" : ""}`}>
          {isAll && <div><span>Today&apos;s leads</span><b>{p.todayLeadsCount}</b></div>}
          <div><span>{p.days === 1 ? "Leads assigned today" : "Leads assigned"}</span><b>{p.assignedCount}</b></div>
          <div><span>Leads attended</span><b>{p.totalLeads}</b></div>
          <div><span>Lead contacts (by date)</span><b>{p.totalTouches}</b></div>
          <div><span>Active days</span><b>{p.activeDays}</b></div>
        </div>
        <div className="laGrid">
          <div className="laBox">
            <h4>Lead status breakdown</h4>
            <div className="laPie">
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie data={pieData} dataKey="count" nameKey="status" innerRadius="55%" outerRadius="85%" paddingAngle={p.statuses.length ? 1 : 0} isAnimationActive={false}>
                    {pieData.map(s => <Cell key={s.status} fill={s.color} />)}
                  </Pie>
                  {p.statuses.length > 0 && <Tooltip content={<StatusTip total={p.totalLeads} />} />}
                </PieChart>
              </ResponsiveContainer>
              <div className="laCenter"><b>{p.totalLeads}</b><span>leads</span></div>
            </div>
            {p.statuses.length > 0 && (
              <ul className="laLegend">
                {p.statuses.map(s => (
                  <li key={s.status}><i style={{ background: s.color }}></i><span>{s.status}</span><b>{s.count}</b><em>{pct(s.count, p.totalLeads)}%</em></li>
                ))}
              </ul>
            )}
          </div>
          <div className="laBox">
            <h4>Leads contacted per day</h4>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={p.chart} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#e6e9f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#7a8699" }} tickLine={false} axisLine={{ stroke: "#d9dee8" }} minTickGap={12} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#7a8699" }} tickLine={false} axisLine={false} />
                <Tooltip content={<DayTip />} cursor={{ fill: "rgba(134,23,111,.06)" }} />
                <Bar dataKey="count" fill="#86176f" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </>
  );
}

class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error("Lead activity section failed", e); }
  render() {
    return this.state.failed
      ? <div className="cardB"><div className="empty laEmpty"><b>Couldn't show lead activity</b>Reload the page to try again.</div></div>
      : this.props.children;
  }
}

// The engine replaces the page's HTML on every render, so the section is re-mounted into the
// new placeholder each time and the old root is released.
let root: Root | null = null, host: HTMLElement | null = null;
export function mountLeadActivity(el: HTMLElement | null, props: LeadActivityProps | null): void {
  if (host !== el || !props) { root?.unmount(); root = null; host = null; }
  if (!el || !props) return;
  if (!root) { root = createRoot(el); host = el; }
  root.render(<Guard><LeadActivity {...props} /></Guard>);
}
