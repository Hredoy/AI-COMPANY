<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * What the company's AI work cost over a date range (UTC days, both ends inclusive), from the three places cost is recorded:
 * agent sessions, direct chat and meeting turns. A session's whole cost is counted on the day the session was created.
 * The model name is not recorded anywhere yet, so there is no per-model breakdown.
 */
class UsageReport
{
    /** @return array<string, mixed> */
    public function between(string $from, string $to): array
    {
        $end = date('Y-m-d', strtotime($to.' +1 day'));
        $rows = DB::select(<<<'SQL'
            select 'sessions' as src, e.employee_id, e.name, p.key as project, to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, sum(s.cost_cents)::bigint as cents
              from agent_sessions s join employees e on e.id = s.employee_id join projects p on p.id = s.project_id
             where s.created_at >= ?::date and s.created_at < ?::date group by 1,2,3,4,5
            union all
            select 'chat', e.employee_id, e.name, null, to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD'), sum(m.cost_cents)::bigint
              from conversation_messages m join conversations c on c.id = m.conversation_id join employees e on e.id = c.employee_id
             where m.created_at >= ?::date and m.created_at < ?::date group by 1,2,3,4,5
            union all
            select 'meetings', e.employee_id, e.name, p.key, to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD'), sum(m.cost_cents)::bigint
              from meeting_messages m join meetings t on t.id = m.meeting_id join projects p on p.id = t.project_id join employees e on e.id = m.employee_id
             where m.created_at >= ?::date and m.created_at < ?::date group by 1,2,3,4,5
            SQL, [$from, $end, $from, $end, $from, $end]);

        $bySource = ['sessions' => 0, 'chat' => 0, 'meetings' => 0];
        $emp = [];
        $proj = [];
        $day = [];
        $total = 0;
        foreach ($rows as $r) {
            $c = (int) $r->cents;
            if ($c === 0) {
                continue;
            }
            $total += $c;
            $bySource[$r->src] += $c;
            $emp[$r->employee_id] ??= ['employee_id' => $r->employee_id, 'name' => $r->name, 'cents' => 0, 'by_source' => ['sessions' => 0, 'chat' => 0, 'meetings' => 0]];
            $emp[$r->employee_id]['cents'] += $c;
            $emp[$r->employee_id]['by_source'][$r->src] += $c;
            $key = $r->project ?? '';
            $proj[$key] ??= ['project' => $r->project, 'cents' => 0];
            $proj[$key]['cents'] += $c;
            $day[$r->day] = ($day[$r->day] ?? 0) + $c;
        }
        ksort($day);
        $sortDesc = fn (array $a) => collect($a)->sortBy([['cents', 'desc']])->values()->all();

        return [
            'from' => $from, 'to' => $to, 'total_cents' => $total, 'by_source' => $bySource,
            'by_employee' => $sortDesc($emp), 'by_project' => $sortDesc($proj),
            'by_day' => collect($day)->map(fn ($c, $d) => ['date' => $d, 'cents' => $c])->values()->all(),
        ];
    }
}
