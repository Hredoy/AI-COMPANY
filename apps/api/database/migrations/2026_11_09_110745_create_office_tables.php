<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('office_rooms', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('key', 50)->unique();
            $t->string('name', 120);
            $t->string('kind', 20); // work | meeting | executive | server | lobby
            $t->foreignUuid('department_id')->nullable()->constrained('departments')->nullOnDelete();
            $t->jsonb('bounds'); // {x0,x1,z0,z1} in metres
            $t->string('accent', 9)->default('#4f46e5');
            $t->timestamps();
        });

        Schema::create('office_workstations', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('room_id')->constrained('office_rooms')->cascadeOnDelete();
            $t->unsignedSmallInteger('slot');
            $t->jsonb('position'); // {x,z,yaw}
            $t->foreignUuid('employee_id')->nullable()->unique()->constrained('employees')->nullOnDelete();
            $t->timestamps();
            $t->unique(['room_id', 'slot']);
        });

        Schema::create('employee_avatars', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('employee_id')->unique()->constrained('employees')->cascadeOnDelete();
            $t->jsonb('params'); // appearance parameters only
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('employee_avatars');
        Schema::dropIfExists('office_workstations');
        Schema::dropIfExists('office_rooms');
    }
};
