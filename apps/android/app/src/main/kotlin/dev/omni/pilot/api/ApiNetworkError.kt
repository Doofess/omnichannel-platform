package dev.omni.pilot.api

import java.io.IOException

/** The request did not complete (offline, reset, or timed out). Safe to retry with the same idempotency key. */
class ApiNetworkError(message: String) : IOException(message)

/** The server answered successfully with a body that does not match the contract. */
class ContractDriftError(route: String) : Exception("Contract drift: $route returned a body that does not match its schema")
