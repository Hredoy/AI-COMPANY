<?php

use App\Http\Controllers\RunnerController as Runner;
use Illuminate\Support\Facades\Route;

// Token only: no cookies, no CSRF. Reached by the runner container.
Route::post('claim', [Runner::class, 'claim']);
Route::post('w/{workspace}/runs/{run}/events', [Runner::class, 'events']);
Route::post('w/{workspace}/runs/{run}/finish', [Runner::class, 'finish']);
