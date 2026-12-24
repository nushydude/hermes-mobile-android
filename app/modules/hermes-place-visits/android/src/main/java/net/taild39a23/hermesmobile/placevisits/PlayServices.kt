package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.GeofencingClient
import com.google.android.gms.location.LocationServices

/** The parts of Google Play services that capture uses. A test replaces them. */
internal object PlayServices {
  /** How long registering the geofences may take. */
  @Volatile var fenceMs = 4_000L
  /** How long to wait for an answer about location updates. */
  @Volatile var answerMs = 5_000L
  @Volatile var available: (Context) -> Boolean =
    { GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(it) == ConnectionResult.SUCCESS }
  @Volatile var geofencing: (Context) -> GeofencingClient = { LocationServices.getGeofencingClient(it) }
  @Volatile var location: (Context) -> FusedLocationProviderClient = { LocationServices.getFusedLocationProviderClient(it) }
}
