package dev.jobagent;

/** An edit refers to something that isn't there, or the file would break a rule. */
public class ProfileException extends RuntimeException {
    public ProfileException(String message) {
        super(message);
    }

    public ProfileException(String message, Throwable cause) {
        super(message, cause);
    }
}
