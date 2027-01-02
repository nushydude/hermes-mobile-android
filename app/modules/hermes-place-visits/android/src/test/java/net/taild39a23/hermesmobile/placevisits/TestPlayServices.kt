package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.app.Application
import android.app.PendingIntent
import android.location.LocationManager
import android.os.Looper
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.GeofencingClient
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import java.lang.reflect.Proxy
import java.util.concurrent.CompletableFuture
import kotlinx.coroutines.runBlocking
import org.robolectric.Shadows.shadowOf

/** Play services that record each request and answer as a test decides. */
internal class TestPlayServices(private val context: Application) {
  /** Method name and the registration it is about, for example "addGeofences". */
  val calls = mutableListOf<Pair<String, PendingIntent>>()
  var geofences: GeofencingRequest? = null
  var answer: (method: String) -> Task<Void> = { Tasks.forResult(null) }
  private val original = Triple(PlayServices.available, PlayServices.geofencing, PlayServices.location)
  private val fenceMs = PlayServices.fenceMs
  private val answerMs = PlayServices.answerMs

  fun install() {
    shadowOf(context).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    shadowOf(context.getSystemService(LocationManager::class.java)).setLocationEnabled(true)
    PlayServices.available = { true }
    PlayServices.geofencing = { client<GeofencingClient>() }
    PlayServices.location = { client<FusedLocationProviderClient>() }
  }
  fun restore() {
    PlayServices.available = original.first
    PlayServices.geofencing = original.second
    PlayServices.location = original.third
    PlayServices.fenceMs = fenceMs
    PlayServices.answerMs = answerMs
  }
  private inline fun <reified T> client(): T =
    Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { _, method, args ->
      calls.add(method.name to args.last() as PendingIntent)
      (args.first() as? GeofencingRequest)?.let { geofences = it }
      answer(method.name)
    } as T

  /** Runs [block] off the main thread, on which Play services deliver their answers. */
  fun <T> run(block: suspend () -> T): T {
    val result = CompletableFuture.supplyAsync { runBlocking { block() } }
    while (!result.isDone) {
      shadowOf(Looper.getMainLooper()).idle()
      Thread.sleep(1)
    }
    return result.get()
  }
}
