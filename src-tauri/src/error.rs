use serde::{ser::SerializeStruct, Serialize, Serializer};

pub type Result<T> = std::result::Result<T, Error>;

/// Messages are shown to the user, so they must never contain secret material.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("The vault is locked.")]
    Locked,
    #[error("A vault already exists.")]
    VaultExists,
    #[error("No vault was found.")]
    NoVault,
    #[error("Wrong password, or the file has been damaged or changed.")]
    Decrypt,
    #[error("This is not a valid vault or backup file.")]
    Format,
    #[error("This file was made by a newer version of the app.")]
    Version,
    #[error("The password must be at least {0} characters long.")]
    WeakPassword(usize),
    #[error("{0}")]
    Invalid(String),
    #[error("That account no longer exists.")]
    NotFound,
    #[error("That backup code no longer exists.")]
    NoBackupCode,
    #[error("That folder no longer exists.")]
    NoFolder,
    #[error("File error: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Platform(String),
}

impl Error {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::Invalid(message.into())
    }

    fn kind(&self) -> &'static str {
        match self {
            Self::Locked => "locked",
            _ => "other",
        }
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        let mut out = s.serialize_struct("Error", 2)?;
        out.serialize_field("kind", self.kind())?;
        out.serialize_field("message", &self.to_string())?;
        out.end()
    }
}
