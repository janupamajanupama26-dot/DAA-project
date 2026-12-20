require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const db = require("./config/db");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, "public")));

// Health check
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        application: "EventKit",
        status: "Online",
        message: "EventKit server is running!"
    });
});

// MySQL connection test
app.get("/api/db-test", async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT DATABASE() AS databaseName, VERSION() AS mysqlVersion"
        );

        res.json({
            success: true,
            message: "EventKit connected to MySQL successfully!",
            database: rows[0].databaseName,
            mysqlVersion: rows[0].mysqlVersion
        });
    } catch (error) {
        console.error("Database connection error:", error.message);

        res.status(500).json({
            success: false,
            message: "MySQL connection failed."
        });
    }
});

// Application APIs
app.use("/api/equipment", require("./routes/equipment"));
app.use("/api/events", require("./routes/events"));
app.use("/api/requirements", require("./routes/requirements"));
app.use("/api/allocations", require("./routes/allocations"));

app.listen(PORT, "0.0.0.0", () => {
    console.log(`EventKit running on port ${PORT}`);
});