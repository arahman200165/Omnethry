# 0025 Files on the phone

## Context

M08 lets the phone take, pick and receive files, send them when the computer is reachable, and show them. The owner chose temporary viewing copies deleted on lock, warnings before a file leaves the app, and uploads that carry on behind a notification.

## Decision

A chosen or shared file is copied at once into app storage, encrypted with a key derived from the queue's database key. A share is copied even while the app is locked, because the permission to read it may not last. The queue holds one row per file beside the capture that declares it.

Kotlin reads, encrypts and uploads the parts, so file bytes never pass through JavaScript. A `dataSync` foreground service keeps the app running while it sends. Android only lets a visible app start one, so it starts when **Save** is pressed, before there is anything to send.

Location is removed by overwriting it in place, the same way the web does it (`Location.kt`). This replaces AndroidX ExifInterface from the plan, which rewrites the file and does not cover the location a motion photo carries in its film.

Viewing copies live in the app's cache. They are deleted when the app locks, starts or loses its pairing, and none is fetched while it is locked. The app locks when it is returned to, so copies stay in app-private storage until then.

## Alternatives

Background uploads through JavaScript tasks, which Android runs too rarely; WorkManager, which may delay a send the owner is waiting for; ExifInterface.

## Consequences

The phone needs the notification permission for the progress notice; uploads work without it. A force-stopped app sends nothing until it is opened. Android may end a `dataSync` service after about six hours in a day; what is left goes the next time the app is open.
