<?php

use App\Http\Controllers\HelperController as Helper;
use Illuminate\Support\Facades\Route;

// Token only: no cookies, no CSRF. Reached by the Windows helper through 127.0.0.1.
Route::post('ping', [Helper::class, 'ping']);
Route::post('claim', [Helper::class, 'claim']);
Route::post('w/{workspace}/tasks/{task}/step', [Helper::class, 'step']);
Route::post('w/{workspace}/tasks/{task}/end', [Helper::class, 'end']);
Route::get('w/{workspace}/steps/{run}', [Helper::class, 'proposal']);
Route::post('w/{workspace}/steps/{run}/result', [Helper::class, 'result']);
