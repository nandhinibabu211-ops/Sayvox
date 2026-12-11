package app.sayvox.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as packages/client/src/cleanup.test.ts, so the phone matches web/desktop. */
class CleanupTest {
    private fun check(input: String, expected: String, dict: List<String> = emptyList()) =
        assertEquals(input, expected, Cleanup.cleanup(input, dict))

    @Test fun keepsSpeechWithoutLatinLetters() {
        check("நாளைக்கு வரேன்", "நாளைக்கு வரேன்.")
        check("...", "")
    }

    @Test fun specExample() = check("um so let's meet on Thursday no wait Friday", "So let's meet on Friday.")

    @Test fun removesFillers() {
        check("Um, I think we should ship.", "I think we should ship.")
        check("so, uh, the build is green", "So, the build is green.")
        check("We need, umm, three more tests.", "We need three more tests.")
        check("Hmm. Let me check.", "Let me check.")
        check("You know, the API is slow.", "The API is slow.")
        check("The API is, you know, slow.", "The API is slow.")
        check("It's, like, really fast.", "It's really fast.")
    }

    @Test fun appliesSelfCorrections() {
        check("Book it for 3 pm sorry I mean 4 pm", "Book it for 4 pm.")
        check("Send it to Priya, no wait, to Arun.", "Send it to Arun.")
        check("Call me on Monday no wait Tuesday please", "Call me on Tuesday please.")
        check("The total is 40 actually no 45 rupees", "The total is 45 rupees.")
    }

    @Test fun leavesLongCorrectionsAlone() {
        val s = "Let's do Friday no wait I think we should move everything to next month instead"
        check(s, "$s.")
    }

    @Test fun keepsMeaningfulWords() {
        check("Send the file na", "Send the file na.")
        check("I need two only", "I need two only.")
        check("I like this design", "I like this design.")
        check("You know the answer", "You know the answer.")
        check("I mean it", "I mean it.")
        check("Actually, it works", "Actually, it works.")
    }

    @Test fun casingAndPunctuation() {
        check("i think so. then i left", "I think so. Then I left.")
        check("Is it ready?", "Is it ready?")
        check("Ship it!", "Ship it!")
        check("hello ,  world  .", "Hello, world.")
    }

    @Test fun dictionaryCasing() {
        check("ask zia about the ZOHO invoice", "Ask Zia about the Zoho invoice.", listOf("Zoho", "Zia", "OpenRouter"))
        check("openrouter is up", "OpenRouter is up.", listOf("OpenRouter"))
    }

    @Test fun fillerOnlyIsEmpty() {
        check("um uh", "")
        check("   ", "")
    }

    @Test fun smartDictation() {
        assertFalse(Cleanup.needsSmartDictation("see you Friday", null))
        assertFalse(Cleanup.needsSmartDictation("  ", "tanglish"))
        assertTrue(Cleanup.needsSmartDictation("see you Friday", "tanglish"))
        assertTrue(Cleanup.needsSmartDictation("நாளைக்கு வரேன்", null))
        assertTrue(Cleanup.needsSmartDictation("naan varen", null))
        assertTrue(Cleanup.needsSmartDictation("write a function that sorts users", null))
    }
}
