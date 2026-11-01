package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.ContractDriftError
import dev.omni.pilot.strings.ErrorsEn
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ErrorTextTest {
    private val he = StringContext(Lang.he, Form.slash)
    private val en = StringContext(Lang.en, Form.slash)

    @Test fun `RATE_LIMITED is the Hebrew error copy`() {
        val text = errorText(ApiProblem(429, "RATE_LIMITED"), he)
        assertEquals(Strings.errorMessage("RATE_LIMITED", he), text)
        assertNotNull(Strings.errorMessage("RATE_LIMITED", he))
        assertTrue(text.any { it in 'א'..'ת' })
    }

    @Test fun `the English copy comes from the English catalog`() {
        assertEquals(ErrorsEn.entries["RATE_LIMITED"], errorText(ApiProblem(429, "RATE_LIMITED"), en))
    }

    @Test fun `a network failure is common networkError`() {
        assertEquals(Strings.t(K.COMMON_NETWORK_ERROR, he), errorText(ApiNetworkError("Timeout on GET /api/v1/me"), he))
        assertEquals(Strings.t(K.COMMON_NETWORK_ERROR, he), errorText(IOException("reset"), he))
    }

    @Test fun `an unknown code or an unrelated failure is common unexpectedError`() {
        val unexpected = Strings.t(K.COMMON_UNEXPECTED_ERROR, he)
        assertEquals(unexpected, errorText(ApiProblem(400, "SOMETHING_NEW"), he))
        assertEquals(unexpected, errorText(ContractDriftError("GET /api/v1/me"), he))
        assertEquals(unexpected, errorText(IllegalStateException("x"), he))
    }

    @Test fun `errorRef keeps the API code, and a catalog key for the local messages`() {
        assertEquals("PHONE_INVALID", errorRef(ApiProblem(400, "PHONE_INVALID")))
        assertEquals(K.COMMON_NETWORK_ERROR, errorRef(ApiNetworkError("x")))
        assertEquals(K.COMMON_UNEXPECTED_ERROR, errorRef(IllegalStateException("x")))
    }

    @Test fun `resolveError reads both a code and a key`() {
        assertEquals(Strings.errorMessage("PHONE_INVALID", he), resolveError("PHONE_INVALID", he))
        assertEquals(Strings.t(K.SIGN_IN_ENTER_EMAIL, he), resolveError(K.SIGN_IN_ENTER_EMAIL, he))
        assertEquals(Strings.t(K.COMMON_UNEXPECTED_ERROR, he), resolveError("NOT_A_CODE", he))
    }

    @Test fun `auth failures map by error code`() {
        assertEquals(AuthFailure.WrongCredentials, authFailureForCode("invalid_credentials"))
        assertEquals(AuthFailure.EmailNotConfirmed, authFailureForCode("email_not_confirmed"))
        assertEquals(AuthFailure.Other, authFailureForCode("over_request_rate_limit"))
        assertEquals(AuthFailure.Other, authFailureForCode(null))
        assertEquals(AuthFailure.Network, authFailureOf(IOException("offline")))
        assertEquals(AuthFailure.Other, authFailureOf(IllegalStateException("x")))
    }
}
