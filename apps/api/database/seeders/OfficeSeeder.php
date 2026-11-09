<?php

namespace Database\Seeders;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeeAvatar;
use App\Models\OfficeRoom;
use App\Models\Workstation;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Layout ported from the CODERSTUFF HQ floor plan (apps/office-prototype/js/world.js, RM table).
 * Rooms keep the prototype's coordinates; names/purposes are repurposed for the AI company.
 */
class OfficeSeeder extends Seeder
{
    /** key => [name, kind, department key|null, [x0,x1,z0,z1], accent] */
    private const ROOMS = [
        'lobby' => ['Entrance Lobby', 'lobby', null, [-13, -4.5, -4.5, -1.0], '#2563ff'],
        'devops' => ['DevOps Room', 'work', 'devops', [-13, -4.5, -1.0, 2.6], '#0891b2'],
        'director' => ['Director\'s Office', 'executive', null, [-13, -6.5, 2.6, 9], '#0f766e'],
        'server' => ['Server Room', 'server', null, [-4.5, -1.4, -6.6, -3.0], '#6d4aff'],
        'engineering' => ['Engineering Floor', 'work', 'engineering', [-2.6, 5.0, -3.0, 4.15], '#16a34a'],
        'design' => ['Design Studio', 'work', 'design', [-2.6, 3.5, 4.15, 9], '#e11d63'],
        'conference' => ['Conference Room', 'meeting', null, [6.5, 13, -3.0, 2.4], '#f59e0b'],
        'ceo' => ['CEO Office', 'executive', null, [6.5, 13, 2.4, 9], '#b8860b'],
        'qa' => ['QA Lab', 'work', 'qa', [6.5, 13, -9, -3.0], '#9333ea'],
    ];

    private const SKIN = [0xf3cfae, 0xe0ac86, 0xd09a74, 0xc68a63, 0xb97a56, 0xa86b48, 0xf1d2b4, 0xd9a37c];
    private const HAIR = [0x15110e, 0x2a1a12, 0x4a2c1a, 0x8a5a2a, 0x0c0c10, 0x7a5a30];
    private const STYLE = ['short', 'long', 'pony', 'bun', 'bald'];
    private const SHIRT = [0xffffff, 0xcfe3f5, 0xf1f2f4, 0xfaf3e0, 0xe3ecf3, 0xf6e3e6];
    private const TIE = [0x8b1e2d, 0x0f766e, 0x7c2d12, 0x1b2a49, 0x3b2f6b];
    private const PANTS = [0x24262c, 0x1f2a44, 0x30323a, 0x2a2d34];

    public function run(): void
    {
        $this->call(WorkforceSeeder::class);

        DB::transaction(function () {
            foreach (self::ROOMS as $key => [$name, $kind, $deptKey, [$x0, $x1, $z0, $z1], $accent]) {
                $dept = $deptKey ? Department::where('key', $deptKey)->first() : null;
                $room = OfficeRoom::updateOrCreate(['key' => $key], [
                    'name' => $name, 'kind' => $kind, 'department_id' => $dept?->id,
                    'bounds' => ['x0' => $x0, 'x1' => $x1, 'z0' => $z0, 'z1' => $z1], 'accent' => $accent,
                ]);
                if ($dept) {
                    $this->seatDepartment($room, $dept, [$x0, $x1, $z0, $z1]);
                }
            }
            foreach (Employee::where('status', 'active')->get() as $e) {
                EmployeeAvatar::firstOrCreate(['employee_id' => $e->id], ['params' => $this->avatarFor($e->employee_id)]);
            }
        });
    }

    private function seatDepartment(OfficeRoom $room, Department $dept, array $b): void
    {
        $employees = Employee::where('department_id', $dept->id)->where('status', 'active')->orderBy('employee_id')->get();
        $n = max(1, $employees->count());
        [$x0, $x1, $z0, $z1] = $b;
        $w = $x1 - $x0;
        $d = $z1 - $z0;
        $cols = (int) ceil(sqrt($n * $w / $d));
        $rows = (int) ceil($n / $cols);
        foreach ($employees as $i => $e) {
            $slot = $i + 1;
            $pos = [
                'x' => round($x0 + (($i % $cols) + 0.5) * ($w / $cols), 2),
                'z' => round($z0 + ((int) ($i / $cols) + 0.5) * ($d / $rows), 2),
                'yaw' => 0,
            ];
            $ws = Workstation::firstOrNew(['room_id' => $room->id, 'slot' => $slot]);
            $ws->position = $pos;
            if (! $ws->employee_id) {
                $ws->employee_id = $e->id;
            }
            $ws->save();
        }
    }

    /** Deterministic appearance parameters from the employee id; carries no gender or identity inference. */
    private function avatarFor(string $employeeId): array
    {
        $h = crc32($employeeId);
        $pick = fn (array $a, int $shift) => $a[(($h >> $shift) ^ ($h >> ($shift + 3))) % count($a)];

        return [
            'skin' => $pick(self::SKIN, 0), 'hair' => $pick(self::HAIR, 2), 'hairStyle' => $pick(self::STYLE, 4),
            'shirt' => $pick(self::SHIRT, 6), 'tie' => $pick(self::TIE, 8), 'pants' => $pick(self::PANTS, 10),
            'glasses' => (($h >> 12) & 3) === 0, 'headset' => false,
        ];
    }
}
