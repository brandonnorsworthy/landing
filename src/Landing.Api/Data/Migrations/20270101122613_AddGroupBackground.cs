using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Landing.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddGroupBackground : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "background",
                table: "groups",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "none");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "background",
                table: "groups");
        }
    }
}
