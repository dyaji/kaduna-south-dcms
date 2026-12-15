import { api, html, render, $, fmt, state, options, daysAgo, today, fail } from '../lib.js';
import { timeChart, barList, fillDays } from '../charts.js';

export default async function dashboard(main) {
  const lgaLocked = state.me.role !== 'admin' && state.me.lga_id;
  render(main, html`<div class="topbar"><div><h1>Campaign performance</h1><div class="muted">${state.campaign || ''}</div></div>
    <form class="filters" id="f">
      <div><label>From</label><input type="date" name="from" value="${daysAgo(29)}" max="${today()}"></div>
      <div><label>To</label><input type="date" name="to" value="${today()}" max="${today()}"></div>
      ${lgaLocked ? '' : html`<div><label>LGA</label><select name="lga_id">${options(state.lgas, '', { blank: 'All 8 LGAs' })}</select></div>`}
    </form></div><div id="silence"></div><div id="body"><p class="muted">Loading…</p></div>`);
  if (state.silence) render($('#silence'), html`<div class="banner warn" role="status">⚠ Campaign silence period for the ${fmt.date(state.silence.date)} election is in force until ${fmt.dt(state.silence.end)}. Only agent logistics messages can go out.</div>`);
  const f = $('#f'); f.onchange = load; await load();

  async function load() {
    const p = new URLSearchParams(Object.entries({ from: f.from.value, to: f.to.value, lga_id: f.lga_id?.value || '' }).filter(([, v]) => v));
    let d; try { d = await api('/dashboard?' + p); } catch (e) { return fail(e); }
    const s = d.social; const fl = d.field; const o = d.outreach;
    const followers = s.by_platform.reduce((a, x) => a + (x.followers || 0), 0);
    const before = s.by_platform.reduce((a, x) => a + (x.followers_before || 0), 0);
    const reach = s.by_platform.reduce((a, x) => a + (x.reach || 0), 0);
    const sent = o.by_channel.reduce((a, x) => a + (x.sent || 0), 0);
    const delivered = o.by_channel.reduce((a, x) => a + (x.delivered || 0), 0);
    const avgResp = s.incidents.avg_response_min;
    render($('#body'), html`
      <div class="section-title">Social media</div>
      <div class="tiles">
        ${tile('Reach in period', fmt.n(reach), `${fmt.n(s.posts_published)} posts published`)}
        ${tile('Followers (all pages)', fmt.n(followers), before ? `${followers - before >= 0 ? '+' : ''}${fmt.n(followers - before)} in period` : 'no earlier figure')}
        ${tile('Open attacks / misinformation', fmt.n(s.incidents.open || 0), `${fmt.n(s.incidents.open_high || 0)} high or critical`)}
        ${tile('Average first response', avgResp == null ? '—' : avgResp < 90 ? `${Math.round(avgResp)} min` : `${(avgResp / 60).toFixed(1)} h`, `${fmt.n(s.incidents.total || 0)} incidents logged`)}
      </div>
      <div class="section-title">Field activity</div>
      <div class="tiles">
        ${tile('Field reports', fmt.n(fl.reports), `${fmt.n(fl.active_reporters)} canvassers reporting`)}
        ${tile('People reached', fmt.n(fl.people), `${fmt.n(fl.households)} households`)}
        ${tile('New supporters signed up', fmt.n(fl.new_supporters), `${fmt.n(fl.wards_covered)} wards visited`)}
        ${tile('Urgent field reports', fmt.n(fl.urgent || 0), 'sent to Situation Room')}
      </div>
      <div class="section-title">Voter outreach &amp; structure</div>
      <div class="tiles">
        ${tile('Messages sent', fmt.n(sent), sent ? `${fmt.pct(delivered, sent)} confirmed delivered` : 'none in period')}
        ${tile('Supporters on database', fmt.n(o.people.total), `${fmt.n(o.people.reachable)} consented to messages`)}
        ${tile('Volunteers', fmt.n(o.people.volunteers), `${fmt.n(o.people.new_in_range)} new records in period`)}
        ${tile('Polling units with an agent', o.pus ? `${fmt.n(o.pus_covered)} / ${fmt.n(o.pus)}` : fmt.n(o.pus_covered), o.pus ? `${fmt.pct(o.pus_covered, o.pus)} covered · ${fmt.n(o.people.agents_ready)} accredited` : 'load PU list in Administration')}
      </div>
      <div class="grid g2">
        <div class="card" id="c1"></div><div class="card" id="c2"></div>
        <div class="card" id="c3"></div><div class="card" id="c4"></div>
      </div>
      <div class="card"><h3>By LGA</h3><div class="tablewrap"><table><thead><tr><th>LGA</th><th class="r">Supporters</th><th class="r">PU agents</th><th class="r">PUs covered</th><th class="r">Field reports</th><th class="r">People reached</th><th class="r">Messages sent</th></tr></thead>
        <tbody>${d.by_lga.map((l) => html`<tr><td>${l.name}</td><td class="r">${fmt.n(l.supporters)}</td><td class="r">${fmt.n(l.agents)}</td>
          <td class="r">${l.pus ? `${fmt.n(l.pus_covered)} / ${fmt.n(l.pus)}` : '—'}</td><td class="r">${fmt.n(l.reports)}</td><td class="r">${fmt.n(l.people_reached)}</td><td class="r">${fmt.n(l.messages_sent)}</td></tr>`)}</tbody></table></div>
        <p class="muted small">Generated ${fmt.dt(d.generated_at)}. Social reach is the sum of the daily figures the social team records for each page.</p></div>`);
    timeChart($('#c1'), { title: 'Social media reach per day', data: fillDays(s.daily, d.range.from, d.range.to, 'reach'), key: 'reach', label: 'Reach', kind: 'line' });
    timeChart($('#c2'), { title: 'Field reports per day', data: fillDays(fl.daily, d.range.from, d.range.to, 'reports'), key: 'reports', label: 'Reports', kind: 'bar' });
    barList($('#c3'), { title: 'People reached in the field, by LGA', data: d.by_lga, key: 'people_reached', label: 'People reached' });
    barList($('#c4'), { title: 'Registered supporters, by LGA', data: d.by_lga, key: 'supporters', label: 'Supporters' });
  }
}
const tile = (label, value, sub) => html`<div class="tile"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
